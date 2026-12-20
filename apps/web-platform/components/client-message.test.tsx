// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { loadPlatformClientMessages } from "#lib/messages";

import { ClientMessage } from "./client-message";
import { PlatformCatalogProvider } from "./platform-messages-context";

describe("ClientMessage", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders from the catalog the provider carries", async () => {
    const messages = loadPlatformClientMessages("en");

    await act(async () => {
      render(
        <Suspense fallback={null}>
          <PlatformCatalogProvider locale="en-US" messages={messages}>
            <ClientMessage message="platform.common.retry" />
          </PlatformCatalogProvider>
        </Suspense>
      );
      await messages;
    });

    expect(screen.getByText("Retry")).toBeDefined();
  });

  it("throws outside the provider", () => {
    expect(() =>
      render(<ClientMessage message="platform.common.retry" />)
    ).toThrow("Client locale requires a ClientMessagesProvider.");
  });
});
