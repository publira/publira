// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getTenantName } from "#lib/public-api";

import { AuthScreenTenantName } from "./auth-screen-tenant-name";

vi.mock("./message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/public-api", () => ({
  getTenantName: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: vi.fn(() => Promise.resolve("tenant-id")),
}));

afterEach(() => {
  cleanup();
});

describe("AuthScreenTenantName", () => {
  it("names the tenant the console is serving", async () => {
    vi.mocked(getTenantName).mockResolvedValue("Acme Publishing");

    render(<h1>{await AuthScreenTenantName()}</h1>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Acme Publishing" })
    ).toBeDefined();
    expect(getTenantName).toHaveBeenCalledWith("tenant-id");
  });

  it("names the console while the public tenant read fails", async () => {
    vi.mocked(getTenantName).mockResolvedValue(null);

    render(<h1>{await AuthScreenTenantName()}</h1>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Admin console" })
    ).toBeDefined();
  });
});
