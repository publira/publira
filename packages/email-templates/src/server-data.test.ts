import { readFile } from "node:fs/promises";

import { beforeAll, describe, expect, it } from "vitest";

import { loadEmailMessages } from "./messages";
import type { Messages } from "./messages";
import { resolveEmail, TEMPLATE_IDS } from "./registry";

interface ServerEmailData {
  data: unknown;
  locale: string;
  name: string;
  template: string;
  time_zone: string;
}

/**
 * The requests `publira worker` builds for every template, written by
 * `TestEmailDataContract` in `server/internal/outbox` through the handlers' own
 * builders. A template whose schema refuses one of them is a mail the renderer
 * refuses, which the worker then sends without its HTML part.
 */
const serverEmailData: readonly ServerEmailData[] = JSON.parse(
  await readFile(
    new URL("../testdata/server-email-data.json", import.meta.url),
    "utf-8"
  )
);

describe("the data the server builds", () => {
  // The schemas do not depend on the language; the messages only word the
  // preview line.
  let messages: Messages;

  beforeAll(async () => {
    messages = await loadEmailMessages("en");
  });

  it("covers every template", () => {
    expect(new Set(serverEmailData.map((entry) => entry.template))).toEqual(
      new Set(TEMPLATE_IDS)
    );
  });

  it.each(serverEmailData)("$name is accepted by its template", (entry) => {
    const resolved = resolveEmail({
      messages,
      data: entry.data,
      locale: entry.locale,
      template: entry.template,
      timeZone: entry.time_zone,
    });

    expect(resolved.ok ? "accepted" : resolved.message).toBe("accepted");
  });
});
