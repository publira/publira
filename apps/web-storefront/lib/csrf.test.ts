import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { forbiddenError, mockForbidden, mockHeaders } = vi.hoisted(() => {
  const error = new Error("forbidden");

  return {
    forbiddenError: error,
    // `forbidden()` throws, which is what stops the request in production.
    mockForbidden: vi.fn((): never => {
      throw error;
    }),
    mockHeaders: vi.fn(),
  };
});

vi.mock("next/headers", () => ({ headers: mockHeaders }));

vi.mock("next/navigation", () => ({ forbidden: mockForbidden }));

const requestHeaders = (values: Record<string, string>): Headers =>
  new Headers(values);

describe("assertSameOrigin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("accepts an Origin that matches Host", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Host: "reader.example.com",
        Origin: "https://reader.example.com",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("uses Referer when Origin is unavailable", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Host: "reader.example.com",
        Referer: "https://reader.example.com/ja/settings",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("accepts an http Origin on the host an https request was sent to", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Host: "web-storefront:3000",
        Origin: "http://reader.example.com",
        "X-Forwarded-Host": "reader.example.com",
        "X-Forwarded-Proto": "https",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("uses X-Forwarded-Host when a reverse proxy supplies the public host", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Host: "web-storefront:3000",
        Origin: "https://reader.example.com",
        "X-Forwarded-Host": "reader.example.com",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("uses the host= of Forwarded ahead of X-Forwarded-Host", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Forwarded: "for=192.0.2.1;host=reader.example.com",
        Host: "web-storefront:3000",
        Origin: "https://reader.example.com",
        "X-Forwarded-Host": "evil.example",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("ignores Forwarded when PUBLIRA_FORWARDED_HEADER_ENABLED is false", async () => {
    vi.stubEnv("PUBLIRA_FORWARDED_HEADER_ENABLED", "false");
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Forwarded: "for=192.0.2.1;host=evil.example",
        Host: "web-storefront:3000",
        Origin: "https://evil.example",
        "X-Forwarded-Host": "reader.example.com",
      })
    );

    const { assertSameOrigin } = await import("./csrf");

    await expect(assertSameOrigin()).rejects.toBe(forbiddenError);
    expect(mockForbidden).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "a mismatched Origin",
      { Host: "reader.example.com", Origin: "https://evil.example" },
    ],
    [
      "a mismatched Origin with a matching Referer",
      {
        Host: "reader.example.com",
        Origin: "https://evil.example",
        Referer: "https://reader.example.com/ja/settings",
      },
    ],
    ["a null Origin", { Host: "reader.example.com", Origin: "null" }],
    [
      "a null Origin with a matching Referer",
      {
        Host: "reader.example.com",
        Origin: "null",
        Referer: "https://reader.example.com/ja/settings",
      },
    ],
    ["a malformed Origin", { Host: "reader.example.com", Origin: "not a URL" }],
    ["no Origin or Referer", { Host: "reader.example.com" }],
    [
      "a cross-site Referer",
      { Host: "reader.example.com", Referer: "https://evil.example/form" },
    ],
    [
      "no host to compare with",
      {
        Origin: "https://reader.example.com",
        Referer: "https://reader.example.com/ja/settings",
      },
    ],
  ])("rejects %s", async (_label, values) => {
    mockHeaders.mockResolvedValue(requestHeaders(values));

    const { assertSameOrigin } = await import("./csrf");

    await expect(assertSameOrigin()).rejects.toBe(forbiddenError);
    expect(mockForbidden).toHaveBeenCalledTimes(1);
  });
});

describe("isSameOriginRequest", () => {
  it.each([
    [
      "an Origin that matches Host",
      { Host: "reader.example.com", Origin: "https://reader.example.com" },
    ],
    [
      "a matching Referer when Origin is unavailable",
      {
        Host: "reader.example.com",
        Referer: "https://reader.example.com/ja/settings",
      },
    ],
    [
      "an http Origin on the host an https request was sent to",
      {
        Host: "web-storefront:3000",
        Origin: "http://reader.example.com",
        "X-Forwarded-Host": "reader.example.com",
        "X-Forwarded-Proto": "https",
      },
    ],
  ])("accepts %s", async (_label, values) => {
    const { isSameOriginRequest } = await import("./csrf");

    expect(isSameOriginRequest(requestHeaders(values))).toBe(true);
  });

  it.each([
    [
      "a mismatched Origin with a matching Referer",
      {
        Host: "reader.example.com",
        Origin: "https://evil.example",
        Referer: "https://reader.example.com/ja/settings",
      },
    ],
    [
      "a null Origin with a matching Referer",
      {
        Host: "reader.example.com",
        Origin: "null",
        Referer: "https://reader.example.com/ja/settings",
      },
    ],
    ["no Origin or Referer", { Host: "reader.example.com" }],
    [
      "no host to compare with",
      {
        Origin: "https://reader.example.com",
        Referer: "https://reader.example.com/ja/settings",
      },
    ],
  ])("refuses %s", async (_label, values) => {
    const { isSameOriginRequest } = await import("./csrf");

    expect(isSameOriginRequest(requestHeaders(values))).toBe(false);
  });
});
