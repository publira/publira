/**
 * Shared liveness / readiness helpers for Next.js apps.
 * Status values match server/internal/health (Go).
 *
 * - GET /livez  — process is up (always 200 + plain "ok")
 * - GET /readyz — dependencies healthy (200 / 503 + JSON `{ status }`)
 */

import { setTimeout as delay } from "node:timers/promises";

export const HEALTH_STATUS_OK = "ok" as const;
export const HEALTH_STATUS_UNAVAILABLE = "unavailable" as const;
export const HEALTH_STATUS_STARTING = "starting" as const;

export type HealthOverallStatus =
  | typeof HEALTH_STATUS_OK
  | typeof HEALTH_STATUS_UNAVAILABLE
  | typeof HEALTH_STATUS_STARTING;

/**
 * Only the overall status: a web app's `/readyz` is reachable on public hosts,
 * so which dependency failed goes to the log rather than to the caller.
 */
export interface ReadyzBody {
  status: HealthOverallStatus;
}

export interface HealthCheck {
  name: string;
  check: (signal: AbortSignal) => Promise<void>;
}

export interface ReadyzOptions {
  /** When false, overall status is "starting" with HTTP 503. */
  ready?: () => boolean;
  /** Per-check timeout in ms (default 2000). */
  timeoutMs?: number;
  /**
   * How long in ms a finished round of checks keeps answering (default 1000).
   * Requests arriving while a round runs share it too, so however often
   * `/readyz` is asked, each dependency is probed at most once per round.
   */
  reuseMs?: number;
}

const DEFAULT_CHECK_TIMEOUT_MS = 2000;
const DEFAULT_REUSE_MS = 1000;

const noStoreHeaders = {
  "cache-control": "no-store",
} as const;

const jsonResponse = (body: ReadyzBody, status: number): Response =>
  new Response(`${JSON.stringify(body)}\n`, {
    headers: {
      ...noStoreHeaders,
      "content-type": "application/json; charset=utf-8",
    },
    status,
  });

const isString = (value: unknown): value is string => typeof value === "string";

const errorMessage = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }

  if (isString(cause)) {
    return cause;
  }

  return "unknown error";
};

/** Liveness: process is accepting HTTP. */
export const createLivezResponse = (): Response =>
  new Response("ok", {
    headers: {
      ...noStoreHeaders,
      "content-type": "text/plain; charset=utf-8",
    },
    status: 200,
  });

/** Swallow late rejections after Promise.race has already settled. */
const swallowLate = async (task: Promise<unknown>): Promise<void> => {
  try {
    await task;
  } catch {
    // intentionally empty
  }
};

/** Resolves true when the check passed within `timeoutMs`. */
const runCheck = async (
  check: HealthCheck,
  timeoutMs: number
): Promise<boolean> => {
  const controller = new AbortController();
  const timeoutGate = new AbortController();
  const checkTask = check.check(controller.signal);

  const timeoutTask = (async () => {
    try {
      await delay(timeoutMs, undefined, { signal: timeoutGate.signal });
    } catch {
      // Check finished first — timer cancelled; resolve harmlessly.
      return;
    }

    controller.abort();
    throw new Error(`health check ${check.name} timed out`);
  })();

  // Prevent unhandledrejection if the loser settles after the race winner.
  void swallowLate(checkTask);
  void swallowLate(timeoutTask);

  try {
    // Race so checks that ignore AbortSignal still fail closed after timeoutMs.
    await Promise.race([checkTask, timeoutTask]);

    return true;
  } catch (error) {
    console.error(`health check ${check.name} failed`, error);

    return false;
  } finally {
    timeoutGate.abort();
  }
};

const runChecks = async (
  checks: readonly HealthCheck[],
  timeoutMs: number
): Promise<boolean> => {
  const results = await Promise.all(
    checks.map((check) => runCheck(check, timeoutMs))
  );

  return results.every(Boolean);
};

/**
 * Readiness: build the `/readyz` handler for `checks`.
 *
 * The handler keeps its round of checks in a closure, so create it once per
 * process (at module scope of the route), not per request.
 */
export const createReadyzHandler = (
  checks: readonly HealthCheck[],
  options: ReadyzOptions = {}
): (() => Promise<Response>) => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  const reuseMs = options.reuseMs ?? DEFAULT_REUSE_MS;
  let round: Promise<boolean> | undefined;

  const currentRound = (): Promise<boolean> => {
    if (round) {
      return round;
    }

    const started = runChecks(checks, timeoutMs);
    round = started;

    const releaseLater = async () => {
      // runChecks never rejects.
      await started;
      // unref keeps the timer from holding the process open.
      setTimeout(() => {
        if (round === started) {
          round = undefined;
        }
      }, reuseMs).unref();
    };

    void releaseLater();

    return started;
  };

  return async () => {
    const passed = await currentRound();

    if (options.ready && !options.ready()) {
      return jsonResponse({ status: HEALTH_STATUS_STARTING }, 503);
    }

    return passed
      ? jsonResponse({ status: HEALTH_STATUS_OK }, 200)
      : jsonResponse({ status: HEALTH_STATUS_UNAVAILABLE }, 503);
  };
};

/**
 * Probe an upstream Go API `/readyz` (or another path) over HTTP.
 * `baseUrl` is the API's base URL (e.g. `http://api:8000/rpc`); an absolute
 * `path` resolves against its origin, so the probe reaches `/readyz` at the
 * root rather than under `/rpc`.
 */
export const checkUpstreamReadyz = async (
  baseUrl: string,
  signal?: AbortSignal,
  path = "/readyz"
): Promise<void> => {
  const trimmed = baseUrl.trim();

  if (!trimmed) {
    throw new Error("upstream base URL is not configured");
  }

  let url: URL;

  try {
    url = new URL(path, trimmed.endsWith("/") ? trimmed : `${trimmed}/`);
  } catch {
    throw new Error(`invalid upstream base URL: ${trimmed}`);
  }

  let response: Response;

  try {
    response = await fetch(url, {
      cache: "no-store",
      headers: { accept: "application/json, text/plain;q=0.9,*/*;q=0.8" },
      method: "GET",
      redirect: "manual",
      signal,
    });
  } catch (error) {
    const detail = errorMessage(error);

    const reason =
      detail === "unknown error" ? "upstream request failed" : detail;

    throw new Error(`upstream ${url.toString()}: ${reason}`, { cause: error });
  }

  if (!response.ok) {
    throw new Error(
      `upstream ${url.pathname} returned HTTP ${response.status}`
    );
  }
};

/** Probe path helpers shared by app proxies. */
export const isHealthProbePath = (pathname: string): boolean =>
  pathname === "/livez" || pathname === "/readyz";
