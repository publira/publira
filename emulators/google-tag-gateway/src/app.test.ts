import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { callsThrough } from "@publira/emulator-shared/testing";

import { createApp } from "./app.ts";

const origin = "http://google-tag-gateway.test";
const { callText } = callsThrough(createApp().request);

describe("the tag gateway emulator", () => {
  it("answers a loader that names its tag", async () => {
    const { body, headers, status } = await callText(
      `${origin}/metrics/?id=G-TEST`
    );

    assert.equal(status, 200);
    assert.match(
      headers.get("content-type") ?? "",
      /^application\/javascript/u
    );
    assert.match(body, /state\.loaded\.push\("G-TEST"\)/u);
  });

  it("answers 404 for a path the gateway has not", async () => {
    const { status } = await callText(`${origin}/metrics/unknown`);

    assert.equal(status, 404);
  });
});
