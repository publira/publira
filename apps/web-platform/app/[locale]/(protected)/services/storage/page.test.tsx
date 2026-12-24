// @vitest-environment jsdom

import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformCatalogProvider } from "#components/platform-messages-context";
import { verifyPlatformSession } from "#lib/auth-session";
import { loadPlatformClientMessages } from "#lib/messages";
import { renderServerComponent } from "#lib/render-server-component";
import { getPlatformStorageSettings } from "#lib/storage-settings";
import type { PlatformStorageSettings } from "#lib/storage-settings-shared";

import PlatformStorageSettingsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

vi.mock("#lib/storage-settings", () => ({
  getPlatformStorageSettings: vi.fn(),
  toPlatformStorageSettings: vi.fn(),
}));

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("./_lib/actions", () => ({
  testPlatformStorageConnectionAction: vi.fn(),
  updatePlatformStorageSettingsAction: vi.fn(),
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

const s3Settings: PlatformStorageSettings = {
  accessKeyId: "PUBLIRAKEY",
  backend: "s3",
  bucket: "publira-media",
  endpoint: "https://s3.platform.example",
  forcePathStyle: true,
  hasSecretAccessKey: true,
  hasServiceAccountKey: false,
  publicBaseUrl: "",
  region: "us-east-1",
  revision: 1n,
};

const gcsSettings: PlatformStorageSettings = {
  ...s3Settings,
  accessKeyId: "",
  backend: "gcs",
  endpoint: "",
  forcePathStyle: false,
  hasSecretAccessKey: false,
  hasServiceAccountKey: true,
  region: "",
};

const messages = loadPlatformClientMessages("en");

const renderPageAs = async (
  role: string,
  settings: PlatformStorageSettings
) => {
  vi.mocked(verifyPlatformSession).mockResolvedValue({
    name: "Avery Quinn",
    publicId: "operator_001",
    role,
  });
  vi.mocked(getPlatformStorageSettings).mockResolvedValue({
    ok: true,
    settings,
  });

  await renderServerComponent(
    <PlatformCatalogProvider locale="en-US" messages={messages}>
      <PlatformStorageSettingsPage />
    </PlatformCatalogProvider>
  );
  await act(async () => {
    await messages;
  });
};

const controls = () =>
  ["button", "checkbox", "radio", "textbox"].flatMap((role) =>
    screen.getAllByRole(role)
  );

const isDisabled = (control: HTMLElement) =>
  control.matches(":disabled") ||
  control.getAttribute("aria-disabled") === "true";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PlatformStorageSettingsPage", () => {
  it("shows an auditor the saved settings with every control disabled and the roles that may change them", async () => {
    await renderPageAs("platform_auditor", s3Settings);

    expect(screen.getByLabelText(/^Bucket/u)).toHaveProperty(
      "value",
      "publira-media"
    );
    expect(
      screen.getByRole("button", { name: "Save storage settings" })
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Test connection" })
    ).toBeDefined();
    expect(controls().filter((control) => !isDisabled(control))).toEqual([]);
    expect(
      screen.getByText(
        "Only an Operator or a Super admin can change this. You have read-only access."
      )
    ).toBeDefined();
  });

  it("disables replacing a saved service account key for an auditor", async () => {
    await renderPageAs("platform_auditor", gcsSettings);

    expect(
      isDisabled(screen.getByRole("button", { name: "Replace key" }))
    ).toBe(true);
  });

  it("leaves every control enabled for an operator", async () => {
    await renderPageAs("platform_operator", s3Settings);

    expect(controls().filter(isDisabled)).toEqual([]);
    expect(screen.queryByText(/You have read-only access/u)).toBeNull();
  });
});
