import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAgreeToLegalPages,
  mockAssertSameOrigin,
  mockRedirect,
  mockRefresh,
  mockRequirePublicSession,
} = vi.hoisted(() => ({
  mockAgreeToLegalPages: vi.fn(),
  mockAssertSameOrigin: vi.fn(),
  mockRedirect: vi.fn((location: string) => {
    throw new Error(`redirect to ${location}`);
  }),
  mockRefresh: vi.fn(),
  mockRequirePublicSession: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ refresh: mockRefresh }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/legal-page-agreements", () => ({
  agreeToLegalPages: mockAgreeToLegalPages,
}));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, href: string) =>
    Promise.resolve(`/${locale}${href}`),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({ getTenantDefaultLocale: () => "en" }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const termsVersionId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const privacyVersionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const thirdVersionId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const form = (
  fields: Record<string, string> = {},
  versionIds: string[] = [termsVersionId, privacyVersionId]
): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    consent: "on",
    locale: "en",
    returnTo: "/series/abc?page=2",
    tenantId,
    ...fields,
  })) {
    data.set(name, value);
  }

  for (const versionId of versionIds) {
    data.append("agreedPageVersionIds", versionId);
  }

  return data;
};

const submit = async (data: FormData) => {
  const { agreeToLegalPagesAction } = await import("./actions");

  return agreeToLegalPagesAction(null, data);
};

describe("agreeToLegalPagesAction", () => {
  beforeEach(() => {
    mockRequirePublicSession.mockResolvedValue("access-token");
  });

  it("records the versions the screen showed and returns the reader where they were", async () => {
    mockAgreeToLegalPages.mockResolvedValueOnce("agreed");

    await expect(submit(form())).rejects.toThrow(
      "redirect to /en/series/abc?page=2"
    );

    expect(mockRequirePublicSession).toHaveBeenCalledExactlyOnceWith(
      "en",
      "/settings/agreement?returnTo=%2Fseries%2Fabc%3Fpage%3D2",
      tenantId
    );
    expect(mockAgreeToLegalPages).toHaveBeenCalledWith(
      tenantId,
      "en",
      [termsVersionId, privacyVersionId],
      "access-token"
    );
  });

  it("keeps the return path on the site", async () => {
    mockAgreeToLegalPages.mockResolvedValueOnce("agreed");

    await expect(
      submit(form({ returnTo: "https://evil.example/" }))
    ).rejects.toThrow(new Error("redirect to /en/"));
  });

  it("never returns the reader to the agreement screen itself", async () => {
    mockAgreeToLegalPages.mockResolvedValueOnce("agreed");

    await expect(
      submit(form({ returnTo: "/settings/agreement?returnTo=%2Fmy" }))
    ).rejects.toThrow(new Error("redirect to /en/"));
  });

  it("asks again without recording anything when the box is not ticked", async () => {
    // An unticked checkbox submits nothing at all.
    const data = form();
    data.delete("consent");

    const state = await submit(data);

    expect(state).toEqual({
      message: "Agree to the listed pages to continue.",
      ok: false,
    });
    expect(mockAgreeToLegalPages).not.toHaveBeenCalled();
  });

  it.each([
    { name: "no version", versionIds: [] },
    {
      name: "three versions",
      versionIds: [termsVersionId, privacyVersionId, thirdVersionId],
    },
  ])("records nothing for a form that names $name", async ({ versionIds }) => {
    const state = await submit(form({}, versionIds));

    expect(state).toMatchObject({ ok: false });
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockAgreeToLegalPages).not.toHaveBeenCalled();
  });

  it("draws the screen again with the pages in force when one changed while it was open", async () => {
    mockAgreeToLegalPages.mockResolvedValueOnce("changed");

    const state = await submit(form());

    expect(state).toEqual({
      message:
        "The pages to agree to have been updated. Read them and agree again.",
      ok: false,
    });
    expect(mockRefresh).toHaveBeenCalledOnce();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("reports a refusal the reader can retry instead of leaving the screen", async () => {
    mockAgreeToLegalPages.mockRejectedValueOnce(
      new ConnectError("slow down", Code.ResourceExhausted)
    );

    const state = await submit(form());

    expect(state).toMatchObject({ ok: false });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("lets a failure no copy describes reach the error boundary", async () => {
    mockAgreeToLegalPages.mockRejectedValueOnce(new Error("boom"));

    await expect(submit(form())).rejects.toThrow("boom");
  });

  describe("a request from another origin", () => {
    it("is refused before the agreement is recorded", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(submit(form())).rejects.toThrow("cross-origin request");

      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockAgreeToLegalPages).not.toHaveBeenCalled();
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});

describe("a session the API turns away", () => {
  it("sends the reader to sign in and back to the screen", async () => {
    mockAgreeToLegalPages.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    await expect(submit(form())).rejects.toThrow(
      "redirect to /login?returnTo=%2Fsettings%2Fagreement%3FreturnTo%3D%252Fseries%252Fabc%253Fpage%253D2&reason=session_revoked"
    );
    expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
      "en",
      "/settings/agreement?returnTo=%2Fseries%2Fabc%3Fpage%3D2",
      expect.any(Function),
      tenantId
    );
  });
});
