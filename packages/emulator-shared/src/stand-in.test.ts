import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatYen,
  isRefused,
  isString,
  parseJSON,
  portFromEnv,
  post,
  refusedPage,
  standIn,
} from "./stand-in.ts";
import { callsThrough, startStorefront } from "./testing.ts";

const storefront = await startStorefront();

describe("portFromEnv", () => {
  it("reads the port the variable names", (t) => {
    process.env.PUBLIRA_E2E_TEST_PORT = "8500";
    t.after(() => {
      delete process.env.PUBLIRA_E2E_TEST_PORT;
    });

    assert.equal(portFromEnv("PUBLIRA_E2E_TEST_PORT"), 8500);
  });

  it("refuses a variable that names no port", () => {
    assert.throws(
      () => portFromEnv("PUBLIRA_E2E_UNSET_PORT"),
      /PUBLIRA_E2E_UNSET_PORT must name the port to listen on/u
    );
  });
});

describe("parseJSON", () => {
  it("answers what the guard takes", () => {
    assert.equal(parseJSON('"episode"', isString), "episode");
  });

  it("answers null for another value and for no JSON at all", () => {
    assert.equal(parseJSON("300", isString), null);
    assert.equal(parseJSON("{", isString), null);
  });
});

describe("standIn", () => {
  const app = standIn().get("/broken", () => {
    throw new Error("no such thing");
  });

  const { callText } = callsThrough(app.request);

  it("answers that it is ready", async () => {
    const { body, status } = await callText("http://stand-in.test/readyz");

    assert.equal(status, 200);
    assert.equal(body, '{"status":"ok"}');
  });

  it("answers a call it does not know with 404, and one that throws with why", async () => {
    const unknown = await callText("http://stand-in.test/unknown");
    const broken = await callText("http://stand-in.test/broken");

    assert.deepEqual([unknown.status, unknown.body], [404, "not found"]);
    assert.deepEqual(
      [broken.status, broken.body],
      [500, "Error: no such thing"]
    );
  });
});

describe("isRefused", () => {
  it("takes every status but a 2xx as a refusal", () => {
    assert.deepEqual(
      [200, 204, 303, 404, 500].map((status) =>
        isRefused({ status, body: "" })
      ),
      [false, false, true, true, true]
    );
  });
});

describe("pages", () => {
  it("escapes what a page quotes", async () => {
    const page = await refusedPage("http://tenant.localhost/?a&b", {
      body: '<b title="no">no</b>',
      status: 500,
    });

    assert.match(
      String(page),
      /<p>http:\/\/tenant\.localhost\/\?a&amp;b answered 500\.<\/p>\s*<pre>&lt;b title=&quot;no&quot;&gt;no&lt;\/b&gt;<\/pre>/u
    );
  });

  it("writes an amount in yen", () => {
    assert.equal(formatYen(1200), "¥1,200");
  });
});

describe("post", () => {
  it("reaches a localhost name on loopback and keeps it in the Host header", async () => {
    storefront.answers.push({ body: "taken", status: 202 });

    const answered = await post(`${storefront.url}?mode=test`, "{}", {
      "x-token": "token",
    });

    assert.deepEqual(answered, { body: "taken", status: 202 });

    const received = storefront.notifications.at(-1);

    assert.equal(received?.body, "{}");
    assert.equal(received?.path, "/webhooks?mode=test");
    assert.equal(received?.headers.host, new URL(storefront.url).host);
    assert.equal(received?.headers["x-token"], "token");
  });

  it("refuses a URL that is not plain HTTP", async () => {
    await assert.rejects(
      post("https://tenant.localhost/webhooks", "{}"),
      /only http is served/u
    );
  });
});
