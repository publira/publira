import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

import {
  clearHistoryAction,
  removeFromHistoryAction,
} from "./reading-history-actions";

const {
  mockAssertSameOrigin,
  mockClearMyReadingHistory,
  mockDeleteMyReadingHistoryEntry,
  mockRefresh,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearMyReadingHistory: vi.fn(),
  mockDeleteMyReadingHistoryEntry: vi.fn(),
  mockRefresh: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ refresh: mockRefresh, updateTag: vi.fn() }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock("#lib/auth-session", () => ({
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/reading-history", () => ({
  clearMyReadingHistory: mockClearMyReadingHistory,
  deleteMyReadingHistoryEntry: mockDeleteMyReadingHistoryEntry,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({ getTenantDefaultLocale: () => "en" }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const episodeId = "e0000000-0000-4000-8000-000000000002";

const historyForm = (): FormData => {
  const data = new FormData();
  data.set("episodeId", episodeId);
  data.set("locale", "en");
  data.set("returnTo", "/my?token=next");
  data.set("tenantId", tenantId);

  return data;
};

describe.each([
  {
    action: removeFromHistoryAction,
    input: { episodeId, tenantId, locale: "en" },
    name: "removeFromHistoryAction",
    write: mockDeleteMyReadingHistoryEntry,
  },
  {
    action: clearHistoryAction,
    input: { locale: "en", tenantId },
    name: "clearHistoryAction",
    write: mockClearMyReadingHistory,
  },
])("$name", ({ action, input, write }) => {
  beforeEach(() => {
    write.mockResolvedValue({ ok: true });
  });

  it("removes it and renders the page again", async () => {
    await expect(action(null, historyForm())).resolves.toEqual({
      message: "",
      ok: true,
    });
    expect(write).toHaveBeenCalledWith(input);
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it("reports a refusal and leaves the page as it was", async () => {
    write.mockResolvedValue({ message: "Too many requests.", ok: false });

    await expect(action(null, historyForm())).resolves.toEqual({
      message: "Too many requests.",
      ok: false,
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("refuses a form that names no tenant", async () => {
    const form = historyForm();
    form.delete("tenantId");

    await expect(action(null, form)).resolves.toMatchObject({ ok: false });
    expect(write).not.toHaveBeenCalled();
  });

  it("brings a reader whose session ended back to the page they were on", async () => {
    write.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    await expect(action(null, historyForm())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fmy%3Ftoken%3Dnext&reason=session_revoked"
    );
  });

  it("refuses a request from another origin before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(action(null, historyForm())).rejects.toThrow(
      "cross-origin request"
    );
    expect(write).not.toHaveBeenCalled();
  });
});

describe("removeFromHistoryAction", () => {
  it("refuses a form whose episode is no record id", async () => {
    const form = historyForm();
    form.set("episodeId", "SeedEPSDAAA2");

    await expect(removeFromHistoryAction(null, form)).resolves.toMatchObject({
      ok: false,
    });
    expect(mockDeleteMyReadingHistoryEntry).not.toHaveBeenCalled();
  });
});
