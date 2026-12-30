import { LRUCache } from "lru-cache";

interface RevalidatedCacheEntry<TValue> {
  /** When the read that produced `value` started (ms since the epoch). */
  readAt: number;
  value: TValue;
}

type ReadOutcome<TValue, TFailure> =
  | { entry: RevalidatedCacheEntry<TValue> }
  | { failure: TFailure };

export interface RevalidatedCacheOptions<TValue> {
  /** How many keys are held; the least recently used goes first. */
  max: number;
  /**
   * The clock reads are stamped with and `ttl` is measured on (ms), for a test
   * to move. Left out, reads are stamped with the time since the epoch and
   * `ttl` is measured on `performance.now()`, which no change of the system
   * clock moves.
   */
  now?: () => number;
  /**
   * When a tag was last revalidated (ms since the epoch), or `undefined` when
   * that cannot be told, which leaves `ttl` to bound how stale a value gets.
   */
  readRevalidatedAt: (tag: string) => Promise<number | undefined>;
  /**
   * The tag whose revalidation makes a held value stale. A value with none
   * waits out `ttl`.
   */
  tagOf: (key: string, value: TValue) => string | undefined;
  /** How long a value is held at most (ms). */
  ttl: number;
}

export interface RevalidatedCacheReader<TValue, TFailure> {
  /**
   * What a failed read answers, given the value still held if there is one.
   * The answer is not held, so the next request reads again. A throw reaches
   * every request that shared the read.
   */
  onFailure: (cause: unknown, held: TValue | undefined) => TFailure;
  read: () => Promise<TValue>;
}

export interface RevalidatedCache<TValue, TFailure> {
  clear: () => void;
  /** Drops every held value `matches` answers `true` for. */
  deleteWhere: (matches: (value: TValue) => boolean) => void;
  get: (
    key: string,
    reader: RevalidatedCacheReader<TValue, TFailure>
  ) => Promise<TFailure | TValue>;
}

/**
 * Values held in this process for code no `"use cache"` runs in, such as a
 * `proxy.ts`, each read again once its cache tag is revalidated after the read
 * that produced it started. Concurrent requests for one key share one read.
 *
 * The reader is given on each `get` rather than here because a cache kept on
 * `globalThis` is shared by separate bundles, and a read has to run with the
 * request state of the bundle that asks for it.
 */
export const createRevalidatedCache = <TValue, TFailure = never>({
  max,
  now,
  readRevalidatedAt,
  tagOf,
  ttl,
}: RevalidatedCacheOptions<TValue>): RevalidatedCache<TValue, TFailure> => {
  const entries = new LRUCache<string, RevalidatedCacheEntry<TValue>>({
    max,
    ttl,
    // At any other resolution, lru-cache holds a time it read until a real
    // timer fires, so it would miss a move of the given clock.
    ...(now && { perf: { now }, ttlResolution: 0 }),
  });

  const inFlight = new Map<string, Promise<ReadOutcome<TValue, TFailure>>>();

  const isCurrent = async (
    key: string,
    { readAt, value }: RevalidatedCacheEntry<TValue>
  ): Promise<boolean> => {
    const tag = tagOf(key, value);

    if (tag === undefined) {
      return true;
    }

    const revalidatedAt = await readRevalidatedAt(tag);

    return revalidatedAt === undefined || readAt > revalidatedAt;
  };

  const readEntry = async (
    key: string,
    { onFailure, read }: RevalidatedCacheReader<TValue, TFailure>
  ): Promise<ReadOutcome<TValue, TFailure>> => {
    const held = entries.get(key);
    const readAt = now?.() ?? Temporal.Now.instant().epochMilliseconds;

    try {
      const entry = { readAt, value: await read() };
      entries.set(key, entry);

      return { entry };
    } catch (error) {
      return { failure: onFailure(error, held?.value) };
    }
  };

  const startRead = (
    key: string,
    reader: RevalidatedCacheReader<TValue, TFailure>
  ): Promise<ReadOutcome<TValue, TFailure>> => {
    const started = (async () => {
      try {
        return await readEntry(key, reader);
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, started);

    return started;
  };

  return {
    clear: () => {
      entries.clear();
    },
    deleteWhere: (matches) => {
      for (const [key, { value }] of entries.entries()) {
        if (matches(value)) {
          entries.delete(key);
        }
      }
    },
    get: async (key, reader) => {
      const held = entries.get(key);

      if (held && (await isCurrent(key, held))) {
        return held.value;
      }

      const pending = inFlight.get(key);

      if (pending) {
        const outcome = await pending;

        if ("failure" in outcome) {
          return outcome.failure;
        }

        // It started before this request did, so the tag may have been
        // revalidated in between, and this request must see that.
        if (await isCurrent(key, outcome.entry)) {
          return outcome.entry.value;
        }
      }

      // A read in flight by now started after this request, so its answer is
      // recent enough whatever the tag says.
      const outcome = await (inFlight.get(key) ?? startRead(key, reader));

      return "failure" in outcome ? outcome.failure : outcome.entry.value;
    },
  };
};
