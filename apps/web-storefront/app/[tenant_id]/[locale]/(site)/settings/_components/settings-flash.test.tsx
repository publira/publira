// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";

import { SettingsFlash } from "./settings-flash";

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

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
