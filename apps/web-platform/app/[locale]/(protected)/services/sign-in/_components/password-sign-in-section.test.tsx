// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";
import type { PlatformSignInSettings } from "#lib/sign-in-settings";

import { PasswordSignInSection } from "./password-sign-in-section";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("../_lib/actions", () => ({ setPasswordSignInAction: vi.fn() }));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

const renderSection = (settings: Partial<PlatformSignInSettings>) =>
  renderServerComponent(
    <PasswordSignInSection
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

const turnOff = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Turn off" });

afterEach(cleanup);

describe("PasswordSignInSection", () => {
  it("can be turned off once a client is registered", async () => {
    await renderSection({ microsoftClientId: "microsoft-client" });

    expect(screen.getByText("On")).toBeDefined();
    expect(turnOff().disabled).toBe(false);
    expect(screen.queryByText(/^Register a Google/u)).toBeNull();
  });

  it("cannot be turned off without a client, and says why", async () => {
    await renderSection({});

    expect(turnOff().disabled).toBe(true);
    expect(screen.getByText(/^Register a Google/u)).toBeDefined();
  });

  it("can only be turned on while it is off", async () => {
    await renderSection({
      googleClientId: "google-client",
      passwordSignInDisabled: true,
    });

    expect(screen.getByText("Off")).toBeDefined();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
  });
});
