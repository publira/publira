import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  configuredRedisUrl,
  createRedisCounter,
  createRequestRateLimiter,
  createSharedCounterConnection,
  parseRedisUrl,
  RATE_LIMIT_WINDOW_SECONDS,
  REDIS_URL_ENV,
} from "./request-rate-limit";
import type {
  SharedCounter,
  SharedCounterClient,
  SharedCounterTransaction,
} from "./request-rate-limit";

const WINDOW_MILLISECONDS = RATE_LIMIT_WINDOW_SECONDS * 1000;

const LIMIT = 6;

/** A shared store in memory, standing in for the Valkey every instance uses. */
const sharedStore = (): SharedCounter => {
  const counts = new Map<string, number>();

  return (key) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);

    return Promise.resolve(count);
  };
};

const unreachable: SharedCounter = () => Promise.resolve(null);

const limiter = (
  options: Omit<
    Parameters<typeof createRequestRateLimiter>[0],
    "limit" | "name"
  >
) => createRequestRateLimiter({ ...options, limit: LIMIT, name: "test" });

/** Charges `client` `times` times and answers how many were admitted. */
const admitted = async (
  charge: ReturnType<typeof createRequestRateLimiter>,
  client: string,
  times: number
): Promise<number> => {
  let count = 0;

  for (let index = 0; index < times; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each charge reads the count the one before it left
    const decision = await charge(client);

    if (decision.allowed) {
      count += 1;
    }
  }

  return count;
};

describe("createRequestRateLimiter", () => {
  it("Refuse a client past the limit and tell it when the window ends", async () => {
    const at = 7 * WINDOW_MILLISECONDS + 2500;

    const charge = limiter({ now: () => at, shared: sharedStore() });

    expect(await admitted(charge, "198.51.100.1", LIMIT)).toBe(LIMIT);
    expect(await charge("198.51.100.1")).toEqual({
      allowed: false,
      retryAfterSeconds: 8,
    });
  });

  it("Serve another client while one is refused", async () => {
    const charge = limiter({ now: () => 0, shared: sharedStore() });

    await admitted(charge, "198.51.100.1", LIMIT + 1);

    expect(await charge("198.51.100.2")).toEqual({ allowed: true });
  });

  it("Admit the client again once the window has passed", async () => {
    let at = 0;

    const charge = limiter({ now: () => at, shared: sharedStore() });

    await admitted(charge, "198.51.100.1", LIMIT + 1);
    at = WINDOW_MILLISECONDS;

    expect(await charge("198.51.100.1")).toEqual({ allowed: true });
  });

  it("Count one client together on two instances sharing the store", async () => {
    const shared = sharedStore();
    const first = limiter({ now: () => 0, shared });
    const second = limiter({ now: () => 0, shared });

    const half = LIMIT / 2;

    expect(await admitted(first, "198.51.100.1", half)).toBe(half);
    expect(await admitted(second, "198.51.100.1", half)).toBe(half);

    const [fromFirst, fromSecond] = [
      await first("198.51.100.1"),
      await second("198.51.100.1"),
    ];

    expect(fromFirst.allowed).toBe(false);
    expect(fromSecond.allowed).toBe(false);
  });

  it("Keep limiting in the process when the shared store is unreachable", async () => {
    const charge = limiter({ now: () => 0, shared: unreachable });

    expect(await admitted(charge, "198.51.100.1", LIMIT + 1)).toBe(LIMIT);
  });

  it("Keep limiting in the process when the shared store fails", async () => {
    const charge = limiter({
      now: () => 0,
      shared: () => Promise.reject(new Error("PUBLIRA_REDIS_URL is malformed")),
    });

    expect(await admitted(charge, "198.51.100.1", LIMIT + 1)).toBe(LIMIT);
  });

  it("Key the shared counter by the window and the client, expiring at the window's end", async () => {
    const calls: [string, number][] = [];

    const charge = limiter({
      now: () => 3 * WINDOW_MILLISECONDS + 9001,
      shared: (key, ttlSeconds) => {
        calls.push([key, ttlSeconds]);

        return Promise.resolve(1);
      },
    });

    await charge("reader");

    expect(calls).toEqual([["3:reader", 1]]);
  });
});

/**
 * A client of the shared store that answers `reply` to every `MULTI` and
 * records the commands queued in it.
 */
const storeClient = ({
  ready = true,
  reply = () => Promise.resolve([1, 1]),
}: {
  ready?: boolean;
  reply?: () => Promise<number[]>;
} = {}) => {
  const queued: unknown[][] = [];

  const transaction: SharedCounterTransaction = {
    execTyped: reply,
    expire: (...command) => {
      queued.push(["expire", ...command]);

      return transaction;
    },
    incr: (key) => {
      queued.push(["incr", key]);

      return transaction;
    },
  };

  const client: SharedCounterClient = {
    connect: () => Promise.resolve(client),
    isReady: ready,
    multi: () => transaction,
    on: () => client,
  };

  return { client, queued };
};

/** Points the shared counters at `url`. */
const configure = (url: string) => {
  vi.stubEnv(REDIS_URL_ENV, url);
  vi.stubEnv(`${REDIS_URL_ENV}_FILE`, undefined);
};

/** An answer that never comes. */
const never = Promise.withResolvers<never>().promise;

describe("createRedisCounter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("Set the expiry only on the request that creates the key", async () => {
    configure("redis://valkey:6379");
    const { client, queued } = storeClient();
    const open = vi.fn(() => client);

    const count = createRedisCounter(
      "test",
      createSharedCounterConnection(open)
    );

    expect(await count("3:reader", 7)).toBe(1);
    expect(open).toHaveBeenCalledWith("redis://valkey:6379");
    expect(queued).toEqual([
      ["incr", "publira:rl:test:3:reader"],
      ["expire", "publira:rl:test:3:reader", 7, "NX"],
    ]);
  });

  it("Count nothing in the store while the client is not ready", async () => {
    configure("redis://valkey:6379");
    const { client, queued } = storeClient({ ready: false });

    const count = createRedisCounter(
      "test",
      createSharedCounterConnection(() => client)
    );

    expect(await count("3:reader", 7)).toBeNull();
    expect(queued).toEqual([]);
  });

  it("Count nothing in the store when it has not answered within a second", async () => {
    configure("redis://valkey:6379");
    const { client } = storeClient({ reply: () => never });

    const count = createRedisCounter(
      "test",
      createSharedCounterConnection(() => client)
    );

    expect(await count("3:reader", 7)).toBeNull();
  });

  it("Keep limiting in the process when the store's URL is refused", async () => {
    configure("redis://:secret@valkey:6379");
    const refused = vi.spyOn(console, "error").mockReturnValue();
    const open = vi.fn(() => storeClient().client);

    const charge = limiter({
      now: () => 0,
      shared: createRedisCounter("test", createSharedCounterConnection(open)),
    });

    expect(await admitted(charge, "198.51.100.1", LIMIT + 1)).toBe(LIMIT);
    expect(open).not.toHaveBeenCalled();
    expect(refused).toHaveBeenCalledOnce();
  });
});

describe("parseRedisUrl", () => {
  it.each([undefined, "", " ", "disabled", "OFF", "false"])(
    "Count in the process alone for %j",
    (raw) => {
      expect(parseRedisUrl(raw)).toBeNull();
    }
  );

  it("Answer the URL it names, trimmed", () => {
    expect(parseRedisUrl(" redis://valkey:6379 ")).toBe("redis://valkey:6379");
    expect(parseRedisUrl("rediss://:secret@valkey:6380")).toBe(
      "rediss://:secret@valkey:6380"
    );
  });

  it("Refuse a password sent over redis://", () => {
    expect(() => parseRedisUrl("redis://:secret@valkey:6379")).toThrow(
      /rediss:\/\//u
    );
  });
});

describe("configuredRedisUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Read the URL from the file PUBLIRA_REDIS_URL_FILE names", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "redis-url-"));
    const file = path.join(directory, "redis-url");

    writeFileSync(file, "rediss://:secret@valkey:6380\n", { mode: 0o600 });
    vi.stubEnv(REDIS_URL_ENV, undefined);
    vi.stubEnv(`${REDIS_URL_ENV}_FILE`, file);

    try {
      expect(configuredRedisUrl()).toBe("rediss://:secret@valkey:6380");
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("Read the URL from the variable when no file is named", () => {
    vi.stubEnv(REDIS_URL_ENV, "redis://valkey:6379");
    vi.stubEnv(`${REDIS_URL_ENV}_FILE`, undefined);

    expect(configuredRedisUrl()).toBe("redis://valkey:6379");
  });
});
