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
        Host: "admin.example.com",
        Origin: "https://admin.example.com",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("uses Referer when Origin is unavailable", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Host: "admin.example.com",
        Referer: "https://admin.example.com/settings",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("accepts an http Origin on the host an https request was sent to", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Host: "web-admin:3000",
        Origin: "http://admin.example.com",
        "X-Forwarded-Host": "admin.example.com",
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
        Host: "web-admin:3000",
        Origin: "https://admin.example.com",
        "X-Forwarded-Host": "admin.example.com",
      })
    );

    const { assertSameOrigin } = await import("./csrf");
    await assertSameOrigin();

    expect(mockForbidden).not.toHaveBeenCalled();
  });

  it("uses the host= of Forwarded ahead of X-Forwarded-Host", async () => {
    mockHeaders.mockResolvedValue(
      requestHeaders({
        Forwarded: "for=192.0.2.1;host=admin.example.com",
        Host: "web-admin:3000",
        Origin: "https://admin.example.com",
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
        Host: "web-admin:3000",
        Origin: "https://evil.example",
        "X-Forwarded-Host": "admin.example.com",
      })
    );

    const { assertSameOrigin } = await import("./csrf");

    await expect(assertSameOrigin()).rejects.toBe(forbiddenError);
    expect(mockForbidden).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "a mismatched Origin",
      { Host: "admin.example.com", Origin: "https://evil.example" },
    ],
    [
      "a mismatched Origin with a matching Referer",
      {
        Host: "admin.example.com",
        Origin: "https://evil.example",
        Referer: "https://admin.example.com/settings",
      },
    ],
    ["a null Origin", { Host: "admin.example.com", Origin: "null" }],
    [
      "a null Origin with a matching Referer",
      {
        Host: "admin.example.com",
        Origin: "null",
        Referer: "https://admin.example.com/settings",
      },
    ],
    ["a malformed Origin", { Host: "admin.example.com", Origin: "not a URL" }],
    ["no Origin or Referer", { Host: "admin.example.com" }],
    [
      "a cross-site Referer",
      { Host: "admin.example.com", Referer: "https://evil.example/form" },
    ],
    [
      "no host to compare with",
      {
        Origin: "https://admin.example.com",
        Referer: "https://admin.example.com/settings",
      },
    ],
  ])("rejects %s", async (_label, values) => {
    mockHeaders.mockResolvedValue(requestHeaders(values));

    const { assertSameOrigin } = await import("./csrf");

    await expect(assertSameOrigin()).rejects.toBe(forbiddenError);
    expect(mockForbidden).toHaveBeenCalledTimes(1);
  });
});
