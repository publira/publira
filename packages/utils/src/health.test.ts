import { setTimeout as delay } from "node:timers/promises";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkUpstreamReadyz,
  createLivezResponse,
  createReadyzHandler,
  HEALTH_STATUS_OK,
  HEALTH_STATUS_STARTING,
  HEALTH_STATUS_UNAVAILABLE,
  isHealthProbePath,
} from "./health";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createLivezResponse", () => {
  it("returns plain ok with no-store", async () => {
    const response = createLivezResponse();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8"
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("ok");
  });
});

describe("createReadyzHandler", () => {
  it("returns 200 with only the overall status when all checks pass", async () => {
    const readyz = createReadyzHandler([
      {
        check: () => Promise.resolve(),
        name: "api",
      },
    ]);

    const response = await readyz();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: HEALTH_STATUS_OK });
  });

  it("returns 503 without naming the check that failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const readyz = createReadyzHandler([
      {
        check: () => Promise.resolve(),
        name: "api",
      },
      {
        check: () => Promise.reject(new Error("connection refused")),
        name: "redis",
      },
    ]);

    const response = await readyz();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: HEALTH_STATUS_UNAVAILABLE,
    });
    expect(console.error).toHaveBeenCalledWith(
      "health check redis failed",
      expect.any(Error)
    );
  });

  it("fails a check that ignores AbortSignal once it times out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const readyz = createReadyzHandler(
      [
        {
          // Outlasts timeoutMs and ignores AbortSignal — Promise.race must still finish.
          check: async () => {
            await delay(60_000);
          },
          name: "hanging",
        },
      ],
      { timeoutMs: 30 }
    );

    const response = await readyz();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: HEALTH_STATUS_UNAVAILABLE,
    });
  });

  it("returns starting when readiness gate is closed", async () => {
    const readyz = createReadyzHandler([], { ready: () => false });

    const response = await readyz();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: HEALTH_STATUS_STARTING });
  });

  it("shares one round of checks among requests that arrive while it runs", async () => {
    const check = vi.fn(async () => {
      await delay(10);
    });

    const readyz = createReadyzHandler([{ check, name: "api" }]);

    const responses = await Promise.all([readyz(), readyz(), readyz()]);

    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200,
    ]);
    expect(check).toHaveBeenCalledOnce();
  });

  it("reuses a finished round until reuseMs has passed", async () => {
    vi.useFakeTimers();

    const check = vi.fn(() => Promise.resolve());

    const readyz = createReadyzHandler([{ check, name: "api" }], {
      reuseMs: 1000,
    });

    await readyz();
    await vi.advanceTimersByTimeAsync(999);
    await readyz();

    expect(check).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(1);
    await readyz();

    expect(check).toHaveBeenCalledTimes(2);
  });

  it("reuses a failed round too, so a failing dependency is not probed per request", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const check = vi.fn(() => Promise.reject(new Error("connection refused")));
    const readyz = createReadyzHandler([{ check, name: "api" }]);

    const first = await readyz();
    const second = await readyz();

    expect([first.status, second.status]).toEqual([503, 503]);
    expect(check).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
  });
});

describe("checkUpstreamReadyz", () => {
  it("probes /readyz at the origin of an /api base URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response('{"status":"ok"}', { status: 200 }))
    );
    await expect(
      checkUpstreamReadyz("http://api.example:8000/rpc")
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      new URL("http://api.example:8000/readyz"),
      expect.objectContaining({ method: "GET" })
    );
  });

  it("rejects when upstream returns non-2xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("no", { status: 503 }))
    );
    await expect(
      checkUpstreamReadyz("http://api.example:8000/rpc")
    ).rejects.toThrow(/HTTP 503/u);
  });

  it("rejects empty base URL", async () => {
    await expect(checkUpstreamReadyz("  ")).rejects.toThrow(/not configured/u);
  });
});

describe("isHealthProbePath", () => {
  it("matches livez and readyz only", () => {
    expect(isHealthProbePath("/livez")).toBe(true);
    expect(isHealthProbePath("/readyz")).toBe(true);
    expect(isHealthProbePath("/healthz")).toBe(false);
    expect(isHealthProbePath("/login")).toBe(false);
  });
});
