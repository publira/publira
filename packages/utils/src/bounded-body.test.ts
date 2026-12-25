import { describe, expect, it } from "vitest";

import { readBoundedBody } from "./bounded-body";

const CHUNK_BYTES = 1024;

/**
 * A post whose body is streamed in 1 KiB chunks up to `totalBytes`, counting
 * how much of it was read.
 */
const streamedPost = (totalBytes: number, headers: HeadersInit = {}) => {
  const read = { bytes: 0 };

  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = Math.min(CHUNK_BYTES, totalBytes - read.bytes);

      if (size <= 0) {
        controller.close();

        return;
      }

      read.bytes += size;
      controller.enqueue(new Uint8Array(size).fill(1));
    },
  });

  // `duplex` is what Node.js asks of a streamed body; lib.dom's `RequestInit`
  // does not name it, so it is passed as a wider object.
  const init = { body, headers, duplex: "half", method: "POST" };

  return { read, request: new Request("https://shop.example.test/", init) };
};

describe("readBoundedBody", () => {
  it("reads a body of exactly the limit", async () => {
    const { request } = streamedPost(CHUNK_BYTES * 4);

    const body = await readBoundedBody(request, CHUNK_BYTES * 4);

    expect(body).toEqual(new Uint8Array(CHUNK_BYTES * 4).fill(1));
  });

  it("reads a request without a body as an empty one", async () => {
    const body = await readBoundedBody(
      new Request("https://shop.example.test/", { method: "POST" }),
      CHUNK_BYTES
    );

    expect(body).toEqual(new Uint8Array());
  });

  it("refuses a larger body and stops reading it past the limit", async () => {
    const { read, request } = streamedPost(CHUNK_BYTES * 64);

    const body = await readBoundedBody(request, CHUNK_BYTES * 4);

    expect(body).toBeNull();
    expect(read.bytes).toBeLessThan(CHUNK_BYTES * 64);
  });

  it("refuses a declared length past the limit without reading the body", async () => {
    const { read, request } = streamedPost(CHUNK_BYTES * 64, {
      "content-length": String(CHUNK_BYTES * 64),
    });

    const body = await readBoundedBody(request, CHUNK_BYTES * 4);

    expect(body).toBeNull();
    expect(read.bytes).toBe(0);
  });

  it("refuses a body that runs past a declared length within the limit", async () => {
    const { request } = streamedPost(CHUNK_BYTES * 64, {
      "content-length": "16",
    });

    expect(await readBoundedBody(request, CHUNK_BYTES * 4)).toBeNull();
  });
});
