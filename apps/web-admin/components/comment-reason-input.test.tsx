// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommentReasonInput } from "./comment-reason-input";

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

afterEach(() => {
  cleanup();
});

describe("CommentReasonInput", () => {
  it("stops at the length the Action accepts", async () => {
    render(await CommentReasonInput({ formId: "form" }));

    const field = screen.getByRole<HTMLTextAreaElement>("textbox");
    expect(field.maxLength).toBe(1000);
    expect(field.required).toBe(false);
  });

  it("asks for a reason the Action requires", async () => {
    render(await CommentReasonInput({ formId: "form", required: true }));

    expect(screen.getByRole<HTMLTextAreaElement>("textbox").required).toBe(
      true
    );
  });
});
