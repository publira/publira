import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EmailUnsubscribeResult } from "#lib/email-unsubscribe";

const { mockAssertSameOrigin, mockRedirect, mockUnsubscribe } = vi.hoisted(
  () => ({
    mockAssertSameOrigin: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    mockUnsubscribe:
      vi.fn<
        (tenantId: string, token: string) => Promise<EmailUnsubscribeResult>
      >(),
  })
);

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/email-unsubscribe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/email-unsubscribe")>()),
  unsubscribeNotificationEmail: mockUnsubscribe,
}));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, href: string) =>
    Promise.resolve(`/${locale}${href}`),
}));

const { unsubscribeNotificationEmailAction } = await import("./actions");

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZWFkZXIifQ.c2lnbmF0dXJl";
const pagePath = "/en/settings/notifications/unsubscribe";

const unsubscribeForm = (submittedToken = token): FormData => {
  const data = new FormData();
  data.set("locale", "en");
  data.set("tenantId", tenantId);
  data.set("token", submittedToken);

  return data;
};

describe("unsubscribeNotificationEmailAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("names the mail it turned off in place of the token", async () => {
    mockUnsubscribe.mockResolvedValueOnce({
      category: "followed_episodes",
      ok: true,
    });

    await expect(
      unsubscribeNotificationEmailAction(null, unsubscribeForm())
    ).rejects.toThrow(
      `NEXT_REDIRECT:${pagePath}?status=unsubscribed&category=followed_episodes`
    );
    expect(mockUnsubscribe).toHaveBeenCalledWith(tenantId, token);
  });

  it("reports a category it has no name for without one", async () => {
    mockUnsubscribe.mockResolvedValueOnce({ category: null, ok: true });

    await expect(
      unsubscribeNotificationEmailAction(null, unsubscribeForm())
    ).rejects.toThrow(`NEXT_REDIRECT:${pagePath}?status=unsubscribed`);
  });

  it.each(["invalid_link", "account_gone"] as const)(
    "reports %s in place of the token",
    async (reason) => {
      mockUnsubscribe.mockResolvedValueOnce({ ok: false, reason });

      await expect(
        unsubscribeNotificationEmailAction(null, unsubscribeForm())
      ).rejects.toThrow(`NEXT_REDIRECT:${pagePath}?status=${reason}`);
    }
  );

  it("reports a token no mail could carry as a link that does not work, without calling the API", async () => {
    await expect(
      unsubscribeNotificationEmailAction(null, unsubscribeForm("a/b"))
    ).rejects.toThrow(`NEXT_REDIRECT:${pagePath}?status=invalid_link`);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it("keeps the reader on the button when trying later can work", async () => {
    mockUnsubscribe.mockResolvedValueOnce({
      cause: new ConnectError("slow down", Code.ResourceExhausted),
      ok: false,
      reason: "rate_limited",
    });

    await expect(
      unsubscribeNotificationEmailAction(null, unsubscribeForm())
    ).resolves.toMatchObject({ ok: false });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before spending the token", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    await expect(
      unsubscribeNotificationEmailAction(null, unsubscribeForm())
    ).rejects.toThrow("forbidden");
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });
});
