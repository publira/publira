import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import { getCoinSettings } from "#lib/coins";

import { CoinsNavigationItem } from "./coins-navigation-item";

vi.mock("#lib/coins", () => ({ getCoinSettings: vi.fn() }));

describe("CoinsNavigationItem", () => {
  it("leaves the entry out when the read failed", async () => {
    vi.mocked(getCoinSettings).mockRejectedValueOnce(new Error("boom"));

    await expect(CoinsNavigationItem()).resolves.toBeNull();
  });

  it("lets the redirect of an operator who is not signed in through", async () => {
    vi.mocked(getCoinSettings).mockImplementationOnce(() => redirect("/login"));

    await expect(CoinsNavigationItem()).rejects.toThrow("NEXT_REDIRECT");
  });
});
