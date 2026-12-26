import { afterEach, describe, expect, it, vi } from "vitest";

import { createRevalidatedCache } from "./revalidated-cache";

const TTL = 60_000;

/**
 * A cache on a clock the test moves, whose tag reads answer the time
 * `revalidate` last recorded. `loseTagStore` stands for a store that cannot be
 * read. `read` answers `first`, then `second`.
 */
const setup = () => {
  let clock = 1000;
  let revalidatedAt: number | undefined = 0;

  const readRevalidatedAt = vi.fn((_tag: string) =>
    Promise.resolve(revalidatedAt)
  );

  const cache = createRevalidatedCache<string | null, string>({
    readRevalidatedAt,
    max: 10,
    now: () => clock,
    tagOf: (key, value) => (value === null ? undefined : `tag:${key}:${value}`),
    ttl: TTL,
  });

  const read = vi
    .fn<() => Promise<string | null>>()
    .mockResolvedValueOnce("first")
    .mockResolvedValueOnce("second");

  const onFailure = vi.fn(
    (cause: unknown, _held: string | null | undefined): string => {
      throw cause;
    }
  );

  return {
    cache,
    onFailure,
    read,
    readRevalidatedAt,
    get: (key = "key") => cache.get(key, { onFailure, read }),
    loseTagStore: () => {
      revalidatedAt = undefined;
    },
    revalidate: () => {
      clock += 10;
      revalidatedAt = clock;
      clock += 10;
    },
  };
};

describe("createRevalidatedCache", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("serves a value it holds without reading again", async () => {
    const { get, read, readRevalidatedAt } = setup();

    await expect(get()).resolves.toBe("first");
    await expect(get()).resolves.toBe("first");

    expect(read).toHaveBeenCalledOnce();
    expect(readRevalidatedAt).toHaveBeenCalledExactlyOnceWith("tag:key:first");
  });

  it("holds each key on its own", async () => {
    const { get, read } = setup();

    await expect(get("a")).resolves.toBe("first");
    await expect(get("b")).resolves.toBe("second");

    expect(read).toHaveBeenCalledTimes(2);
  });

  describe("staleness", () => {
    it("reads again once the tag is revalidated", async () => {
      const { get, read, revalidate } = setup();

      await get();
      revalidate();

      await expect(get()).resolves.toBe("second");
      await expect(get()).resolves.toBe("second");
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("reads again when the tag is revalidated while the read is running", async () => {
      const { get, revalidate } = setup();

      const running = get();
      revalidate();
      await running;

      await expect(get()).resolves.toBe("second");
    });

    it("keeps what it holds when the tag's time cannot be read", async () => {
      const { get, loseTagStore, read } = setup();

      await get();
      loseTagStore();

      await expect(get()).resolves.toBe("first");
      expect(read).toHaveBeenCalledOnce();
    });

    it("reads again once the TTL runs out", async () => {
      // lru-cache takes the `performance` object at import, before fake timers
      // replace it, and holds a time it read until a timer of its own fires.
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      let elapsed = 1000;
      vi.spyOn(performance, "now").mockImplementation(() => elapsed);

      const elapse = (ms: number) => {
        elapsed += ms;
        vi.advanceTimersByTime(ms);
      };

      const { get, read } = setup();

      await get();
      elapse(TTL);
      await expect(get()).resolves.toBe("first");

      elapse(1);
      await expect(get()).resolves.toBe("second");
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("holds a value without a tag until the TTL, asking about no tag", async () => {
      const { get, read, readRevalidatedAt, revalidate } = setup();
      read.mockReset();
      read.mockResolvedValue(null);

      await expect(get()).resolves.toBeNull();
      revalidate();
      await expect(get()).resolves.toBeNull();

      expect(read).toHaveBeenCalledOnce();
      expect(readRevalidatedAt).not.toHaveBeenCalled();
    });
  });

  describe("concurrent requests", () => {
    it("share one read of a key nothing is held for", async () => {
      const { get, read } = setup();

      await expect(Promise.all([get(), get(), get()])).resolves.toEqual([
        "first",
        "first",
        "first",
      ]);
      expect(read).toHaveBeenCalledOnce();
    });

    it("share one read of a key whose tag was revalidated", async () => {
      const { get, read, revalidate } = setup();

      await get();
      revalidate();

      await expect(Promise.all([get(), get(), get()])).resolves.toEqual([
        "second",
        "second",
        "second",
      ]);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("that arrive after a revalidation share a new read rather than the answer of an older one", async () => {
      const { get, read, revalidate } = setup();

      const before = get();
      revalidate();
      const after = Promise.all([get(), get(), get()]);

      await expect(before).resolves.toBe("first");
      await expect(after).resolves.toEqual(["second", "second", "second"]);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("share one failure", async () => {
      const { get, onFailure, read } = setup();
      const failure = new Error("unavailable");
      read.mockReset();
      read.mockRejectedValueOnce(failure).mockResolvedValueOnce("second");

      await expect(Promise.allSettled([get(), get()])).resolves.toEqual([
        { reason: failure, status: "rejected" },
        { reason: failure, status: "rejected" },
      ]);
      expect(read).toHaveBeenCalledOnce();
      expect(onFailure).toHaveBeenCalledOnce();

      await expect(get()).resolves.toBe("second");
    });
  });

  describe("a failed read", () => {
    it("rejects with what onFailure throws, and holds nothing", async () => {
      const { get, onFailure, read } = setup();
      const failure = new Error("unavailable");
      read.mockReset();
      read.mockRejectedValueOnce(failure).mockResolvedValueOnce("second");

      await expect(get()).rejects.toBe(failure);
      expect(onFailure).toHaveBeenCalledExactlyOnceWith(failure, undefined);

      await expect(get()).resolves.toBe("second");
    });

    it("answers what onFailure returns, without holding it", async () => {
      const { get, onFailure, read } = setup();
      read.mockReset();
      read
        .mockRejectedValueOnce(new Error("unavailable"))
        .mockResolvedValueOnce("second");
      onFailure.mockReturnValueOnce("fallback");

      await expect(get()).resolves.toBe("fallback");
      await expect(get()).resolves.toBe("second");
    });

    it("hands onFailure the stale value, which stays held for the next failure", async () => {
      const { get, onFailure, read, revalidate } = setup();
      const failure = new Error("unavailable");

      await get();
      revalidate();
      read.mockReset();
      read.mockRejectedValue(failure);

      await expect(get()).rejects.toBe(failure);
      await expect(get()).rejects.toBe(failure);

      expect(onFailure.mock.calls).toEqual([
        [failure, "first"],
        [failure, "first"],
      ]);
    });
  });

  it("drops the values deleteWhere matches and keeps the others", async () => {
    const { cache, get, read } = setup();
    read.mockResolvedValueOnce("third");

    await get("a");
    await get("b");
    cache.deleteWhere((value) => value === "first");

    await expect(get("b")).resolves.toBe("second");
    await expect(get("a")).resolves.toBe("third");
  });

  it("drops every value on clear", async () => {
    const { cache, get } = setup();

    await get();
    cache.clear();

    await expect(get()).resolves.toBe("second");
  });
});
