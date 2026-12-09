import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  JSON_KEEPALIVE_INTERVAL_MS,
  jsonKeepaliveBody,
} from "./json-keepalive-body";

/** What a body has sent so far. */
interface ReadSoFar {
  done: boolean;
  error?: unknown;
  text: string;
}

/** Reads a body as it arrives, so a test can look at what has come so far. */
const collect = (body: ReadableStream<Uint8Array>) => {
  const decoder = new TextDecoder();

  const read: ReadSoFar = { done: false, text: "" };

  void (async () => {
    const reader = body.getReader();

    try {
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- a body is read in order
        const { done, value } = await reader.read();

        if (done) {
          read.done = true;

          return;
        }

        read.text += decoder.decode(value);
      }
    } catch (error) {
      read.error = error;
    }
  })();

  return read;
};

describe("jsonKeepaliveBody", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends a newline at once and on every interval until the answer is in", async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const read = collect(jsonKeepaliveBody(promise));

    await vi.advanceTimersByTimeAsync(0);
    expect(read.text).toBe("\n");

    await vi.advanceTimersByTimeAsync(JSON_KEEPALIVE_INTERVAL_MS * 40);
    expect(read.text).toBe("\n".repeat(41));
    expect(read.done).toBe(false);

    resolve({ ok: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(read.text).toBe(`${"\n".repeat(41)}{"ok":true}`);
    expect(read.done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads as the answer alone", async () => {
    const answer = { message: "Imported 1 episode.", ok: true };
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const response = new Response(jsonKeepaliveBody(promise));

    await vi.advanceTimersByTimeAsync(JSON_KEEPALIVE_INTERVAL_MS * 3);
    resolve(answer);

    expect(await response.json()).toEqual(answer);
  });

  it("stops sending once nobody reads it, while the work carries on", async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const settled = vi.fn();

    void promise.then(settled);

    await jsonKeepaliveBody(promise).cancel();
    expect(vi.getTimerCount()).toBe(0);

    resolve({ ok: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(settled).toHaveBeenCalledOnce();
  });

  it("errors the body when the answer cannot be had", async () => {
    const read = collect(
      jsonKeepaliveBody(Promise.reject(new Error("broken")))
    );

    await vi.advanceTimersByTimeAsync(0);

    expect(read.text).toBe("\n");
    expect(read.error).toEqual(new Error("broken"));
    expect(vi.getTimerCount()).toBe(0);
  });
});
