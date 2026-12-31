import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  escapeHTML,
  formatYen,
  isString,
  parseJSON,
  portFromEnv,
  post,
  refusedPage,
} from "./stand-in.ts";
import { startStorefront } from "./testing.ts";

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

describe("pages", () => {
  it("escapes what a page quotes", () => {
    assert.equal(
      escapeHTML('<a href="&">'),
      "&lt;a href=&quot;&amp;&quot;&gt;"
    );
    assert.match(
      refusedPage("http://tenant.localhost/", 500, "<b>no</b>"),
      /answered 500\.<\/p>\n<pre>&lt;b&gt;no&lt;\/b&gt;<\/pre>/u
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
