// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { PlatformCatalogProvider } from "#components/platform-messages-context";
import { loadPlatformClientMessages } from "#lib/messages";

import { TenantDomainFields } from "./tenant-domain-fields";

const messages = loadPlatformClientMessages("en");

const PREFIX_LINE =
  "If no admin domain is set, the admin console uses the public domain with “admin.” in front.";

afterEach(() => {
  cleanup();
});

const renderFields = async () => {
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <PlatformCatalogProvider locale="en-US" messages={messages}>
          <TenantDomainFields>
            <p>Cautions</p>
          </TenantDomainFields>
        </PlatformCatalogProvider>
      </Suspense>
    );
    await messages;
  });
};

const typeDomain = (value: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: /^Domain/u }), {
    target: { value },
  });
};

describe("TenantDomainFields", () => {
  it("says admin. goes in front of the public domain while Domain is empty", async () => {
    await renderFields();

    expect(screen.getByText(PREFIX_LINE)).toBeDefined();
  });

  it("names the console's host from the domain typed, and goes back once it is cleared", async () => {
    await renderFields();

    typeDomain(" comics.example.com ");
    expect(
      screen.getByText(
        "If no admin domain is set, admin.comics.example.com is used."
      )
    ).toBeDefined();
    expect(screen.queryByText(PREFIX_LINE)).toBeNull();

    typeDomain("");
    expect(screen.getByText(PREFIX_LINE)).toBeDefined();
  });
});
