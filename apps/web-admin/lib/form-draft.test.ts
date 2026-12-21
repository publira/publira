// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  formDraftKey,
  readFormDraft,
  removeFormDraft,
  subscribeFormDrafts,
  writeFormDraft,
} from "./form-draft";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("formDraftKey", () => {
  it("keeps a separator inside a part from joining two scopes into one", () => {
    expect(formDraftKey("episode-title", "a:b", "c")).not.toBe(
      formDraftKey("episode-title", "a", "b:c")
    );
  });
});

describe("form drafts", () => {
  it("reports a draft written in this tab to its subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFormDrafts(listener);

    expect(writeFormDraft("key", "Draft")).toBe(true);
    expect(readFormDraft("key")).toBe("Draft");
    removeFormDraft("key");
    unsubscribe();
    writeFormDraft("key", "Draft");

    expect(listener).toHaveBeenCalledTimes(2);
    expect(readFormDraft("key")).toBe("Draft");
  });

  it("answers that nothing was kept when the browser refuses the write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError"
      );
    });

    expect(writeFormDraft("key", "Draft")).toBe(false);
    expect(readFormDraft("key")).toBeNull();
  });

  it("reads no draft when the browser refuses localStorage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Access is denied.", "SecurityError");
    });

    expect(readFormDraft("key")).toBeNull();
  });
});
