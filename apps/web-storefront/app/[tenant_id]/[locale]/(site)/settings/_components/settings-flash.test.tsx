// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";

import { SettingsFlash } from "./settings-flash";

// The accessor reads `next/root-params`, which only the Next.js compiler can
// provide. The catalog is the real one.
vi.mock("#lib/get-messages", async () => {
  const { getMessagesFor } = await import("#lib/messages");

  return { getMessages: () => getMessagesFor("en") };
});

afterEach(cleanup);

const renderFlash = async (query: Record<string, string>) => {
  render(
    await resolveServerTree(
      SettingsFlash({ searchParams: Promise.resolve(query) })
    )
  );
};

describe("SettingsFlash", () => {
  it("words a success notice from the catalog as a status live region", async () => {
    await renderFlash({ notice: "profile_updated" });

    expect(screen.getByRole("status").textContent).toBe(
      "Your profile has been updated."
    );
  });

  it("words a failure notice from the catalog as an alert", async () => {
    await renderFlash({ notice: "password_mismatch" });

    expect(screen.getByRole("alert").textContent).toBe(
      "The passwords do not match. Enter the same password in both fields."
    );
  });

  it("names the provider a linked-account notice is about", async () => {
    await renderFlash({ notice: "linked_account_linked", provider: "apple" });

    expect(screen.getByRole("status").textContent).toBe(
      "Your Apple account was linked. You can now sign in with it."
    );
  });

  it.each([
    ["no notice", {}],
    [
      "a sentence in place of a code",
      { notice: "Your account has been suspended.", status: "success" },
    ],
    ["the sentence parameter the screens used to read", { message: "Saved" }],
    [
      "a linked-account notice without its provider",
      {
        notice: "linked_account_linked",
      },
    ],
  ])("shows nothing for %s", async (_case, query) => {
    await renderFlash(query);

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
