// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { loadStorefrontClientMessages } from "#lib/messages";

import { ClientMessage } from "./client-message";
import { StorefrontCatalogProvider } from "./storefront-messages-context";

describe("ClientMessage", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders from the catalog the provider carries", async () => {
    const messages = loadStorefrontClientMessages("en");

    await act(async () => {
      render(
        <Suspense fallback={null}>
          <StorefrontCatalogProvider locale="en-US" messages={messages}>
            <ClientMessage message="storefront.common.retry" />
          </StorefrontCatalogProvider>
        </Suspense>
      );
      await messages;
    });

    expect(screen.getByText("Try again")).toBeDefined();
  });

  it("throws outside the provider", () => {
    expect(() =>
      render(<ClientMessage message="storefront.common.retry" />)
    ).toThrow("Client locale requires a ClientMessagesProvider.");
  });
});

describe("loadStorefrontClientMessages", () => {
  it("carries the storefront namespace alone", async () => {
    const messages = await loadStorefrontClientMessages("en");

    expect(Object.keys(messages)).toEqual(["storefront"]);
  });
});
