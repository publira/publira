// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";
import type { PlatformSignInSettings } from "#lib/sign-in-settings";

import { ProviderMfaSection } from "./provider-mfa-section";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("../_lib/actions", () => ({ setProviderMfaAction: vi.fn() }));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

const renderSection = (settings: Partial<PlatformSignInSettings>) =>
  renderServerComponent(
    <ProviderMfaSection
      settings={{
        googleClientId: "",
        microsoftClientId: "",
        microsoftDirectoryId: "",
        passwordSignInDisabled: false,
        providerMfaAccepted: false,
        revision: 3n,
        ...settings,
      }}
    />
  );

const turnOn = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Turn on" });

afterEach(cleanup);

describe("ProviderMfaSection", () => {
  it("can be turned on once a client is registered", async () => {
    await renderSection({ googleClientId: "google-client" });

    expect(screen.getByText("Off")).toBeDefined();
    expect(turnOn().disabled).toBe(false);
  });

  it("cannot be turned on without a client, and says why", async () => {
    await renderSection({});

    expect(turnOn().disabled).toBe(true);
    expect(
      screen.getByText("Register a Google or Microsoft client to turn it on.")
    ).toBeDefined();
  });

  it("can only be turned off while it is on", async () => {
    await renderSection({
      microsoftClientId: "microsoft-client",
      providerMfaAccepted: true,
    });

    expect(screen.getByText("On")).toBeDefined();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
  });
});
