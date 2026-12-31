import assert from "node:assert/strict";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";

import {
  callJSON,
  callText,
  startEmulator,
} from "@publira/emulators-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_PORT"
);

interface RecordedRequest {
  body: string;
  headers: Record<string, string>;
  method: string;
  url: string;
}

const recorded = async (): Promise<RecordedRequest[]> => {
  const { body } = await callJSON<RecordedRequest[]>(
    `${origin}/__e2e/requests`
  );

  return body;
};

describe("the tag gateway emulator", () => {
  beforeEach(async () => {
    await callText(`${origin}/__e2e/requests`, { method: "DELETE" });
  });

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

  it("answers a hit with Google's cookies beside the ones a storefront drops", async () => {
    const { headers, status } = await callText(
      `${origin}/metrics/g/collect?tid=G-TEST`,
      { method: "POST" }
    );

    assert.equal(status, 204);
    assert.equal(headers.get("clear-site-data"), '"cookies"');
    assert.deepEqual(
      headers.getSetCookie().map((cookie) => cookie.split("=")[0]),
      [
        "FPLC",
        "_ga",
        "publira_web_storefront_auth",
        "__Host-publira_web_storefront_auth",
        "e2e_stand_in",
      ]
    );
  });

  it("records what was forwarded, oldest first, until it is told to forget", async () => {
    await callText(`${origin}/metrics/healthy`);
    await callText(`${origin}/metrics/g/collect?v=2`, {
      form: { en: "page_view" },
      headers: { "x-forwarded-for": "192.0.2.1" },
    });

    const requests = await recorded();

    assert.deepEqual(
      requests.map(({ body, method, url }) => ({ body, method, url })),
      [
        { body: "", method: "GET", url: "/metrics/healthy" },
        {
          body: "en=page_view",
          method: "POST",
          url: "/metrics/g/collect?v=2",
        },
      ]
    );
    assert.equal(requests[1]?.headers["x-forwarded-for"], "192.0.2.1");

    await callText(`${origin}/__e2e/requests`, { method: "DELETE" });

    assert.deepEqual(await recorded(), []);
  });

  it("answers 404 for a path the gateway has not", async () => {
    const { status } = await callText(`${origin}/metrics/unknown`);

    assert.equal(status, 404);
  });
});
