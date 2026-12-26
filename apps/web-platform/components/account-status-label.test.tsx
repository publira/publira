// @vitest-environment jsdom

import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";

import { AccountStatusLabel } from "./account-status-label";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

afterEach(cleanup);

describe("AccountStatusLabel", () => {
  it.each([
    ["active", "Active"],
    ["inactive", "Inactive"],
    ["suspended", "Suspended"],
  ])("labels %s as %s", async (status, label) => {
    const { container } = await renderServerComponent(
      <AccountStatusLabel status={status} />
    );

    expect(container.textContent).toBe(label);
  });

  it.each(["unknown_status", "toString"])(
    "shows the unknown status %s as stored",
    async (status) => {
      const { container } = await renderServerComponent(
        <AccountStatusLabel status={status} />
      );

      expect(container.textContent).toBe(status);
    }
  );
});
