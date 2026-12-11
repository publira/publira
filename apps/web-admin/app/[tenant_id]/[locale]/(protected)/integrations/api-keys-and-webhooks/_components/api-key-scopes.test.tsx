// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiKeyScopes } from "./api-key-scopes";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(() => {
  cleanup();
});

describe("ApiKeyScopes", () => {
  it("lists a scope this console has no word for as unknown, beside the ones it names", () => {
    render(<ApiKeyScopes scopes={["catalog"]} unknownScopes={[99]} />);

    expect(screen.getByText("Catalog")).toBeTruthy();
    expect(screen.getByText("Unknown scope (99)")).toBeTruthy();
  });
});
