import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EmailUnsubscribeResult } from "#lib/email-unsubscribe";

const { mockUnsubscribe } = vi.hoisted(() => ({
  mockUnsubscribe:
    vi.fn<
      (tenantId: string, token: string) => Promise<EmailUnsubscribeResult>
    >(),
}));

vi.mock("#lib/email-unsubscribe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/email-unsubscribe")>()),
  unsubscribeNotificationEmail: mockUnsubscribe,
}));

const { GET, POST } = await import("./route");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZWFkZXIifQ.c2lnbmF0dXJl";

const unsubscribeUrl = (token: string | null = TOKEN) => {
  const url = new URL("https://shop.example.test/api/v1/unsubscribe");

  if (token !== null) {
    url.searchParams.set("token", token);
  }

  return url;
};

const oneClick = (
  body: BodyInit = "List-Unsubscribe=One-Click",
  init: { headers?: Record<string, string>; token?: string | null } = {}
) =>
  new Request(unsubscribeUrl(init.token), {
    body,
    headers: init.headers ?? {
      "content-type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

const params = (tenantId = TENANT_ID) => ({
  params: Promise.resolve({ tenant_id: tenantId }),
});

describe("GET /api/v1/unsubscribe", () => {
  it("sends the reader to the confirmation page without turning anything off", () => {
    const response = GET(new Request(unsubscribeUrl()));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      `/settings/notifications/unsubscribe?token=${TOKEN}`
    );
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it("drops a token no mail could carry", () => {
    const response = GET(new Request(unsubscribeUrl("a b")));

    expect(response.headers.get("location")).toBe(
      "/settings/notifications/unsubscribe"
    );
  });
});

describe("POST /api/v1/unsubscribe", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUnsubscribe.mockResolvedValue({ category: "comments", ok: true });
  });

  it("turns the mail off for a urlencoded one-click body without a session", async () => {
    const response = await POST(oneClick(), params());

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("location")).toBeNull();
    expect(mockUnsubscribe).toHaveBeenCalledWith(TENANT_ID, TOKEN);
  });

  it("takes the one-click body as multipart/form-data too", async () => {
    const form = new FormData();
    form.set("List-Unsubscribe", "One-Click");

    const response = await POST(oneClick(form, { headers: {} }), params());

    expect(response.status).toBe(200);
    expect(mockUnsubscribe).toHaveBeenCalledWith(TENANT_ID, TOKEN);
  });

  it("does not need the request to come from the site", async () => {
    const response = await POST(
      oneClick("List-Unsubscribe=One-Click", {
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://mail.example.net",
        },
      }),
      params()
    );

    expect(response.status).toBe(200);
  });

  it.each([
    ["no body field", ""],
    ["another value", "List-Unsubscribe=Yes"],
  ])("refuses %s without calling the API", async (_label, body) => {
    const response = await POST(oneClick(body), params());

    expect(response.status).toBe(400);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it("refuses a body in another encoding", async () => {
    const response = await POST(
      oneClick(JSON.stringify({ "List-Unsubscribe": "One-Click" }), {
        headers: { "content-type": "application/json" },
      }),
      params()
    );

    expect(response.status).toBe(400);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it("refuses a body past the bound", async () => {
    const response = await POST(
      oneClick(`List-Unsubscribe=One-Click&pad=${"a".repeat(5000)}`),
      params()
    );

    expect(response.status).toBe(413);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it("refuses a URL without a usable token", async () => {
    const response = await POST(oneClick(undefined, { token: null }), params());

    expect(response.status).toBe(400);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it("refuses a malformed tenant segment", async () => {
    const response = await POST(oneClick(), params("not-a-tenant"));

    expect(response.status).toBe(400);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });

  it("answers a link that does not work as a bad request", async () => {
    mockUnsubscribe.mockResolvedValue({ ok: false, reason: "invalid_link" });

    const response = await POST(oneClick(), params());

    expect(response.status).toBe(400);
  });

  it("answers an account that is gone as not found", async () => {
    mockUnsubscribe.mockResolvedValue({ ok: false, reason: "account_gone" });

    const response = await POST(oneClick(), params());

    expect(response.status).toBe(404);
  });

  it("asks the sender to come back when the API says so", async () => {
    mockUnsubscribe.mockResolvedValue({
      cause: new ConnectError(
        "slow down",
        Code.ResourceExhausted,
        new Headers({ "retry-after": "120" })
      ),
      ok: false,
      reason: "rate_limited",
    });

    const response = await POST(oneClick(), params());

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("120");
  });

  it("answers an unavailable API as a retryable 503", async () => {
    mockUnsubscribe.mockResolvedValue({
      cause: new ConnectError("down", Code.Unavailable),
      ok: false,
      reason: "unavailable",
    });

    const response = await POST(oneClick(), params());

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("30");
  });
});
