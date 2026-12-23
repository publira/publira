import { readFile } from "node:fs/promises";

import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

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

const templateProps = z.object({ data: z.record(z.string(), z.unknown()) });

describe("the data the server builds", () => {
  // The schemas do not depend on the language; the messages only word the
  // preview line.
  let messages: Messages;

  beforeAll(async () => {
    messages = await loadEmailMessages("en");
  });

  /**
   * The fields of a template's schema, read off the data it hands its
   * component: parsing fills in a default the server left out and drops a
   * field the schema does not have.
   */
  const dataFields = (template: string): string[] => {
    const fields = serverEmailData
      .filter((entry) => entry.template === template)
      .flatMap((entry) => {
        const resolved = resolveEmail({
          messages,
          template,
          data: entry.data,
          locale: entry.locale,
          timeZone: entry.time_zone,
        });

        return resolved.ok
          ? Object.keys(templateProps.parse(resolved.element.props).data)
          : [];
      });

    return [...new Set(fields)].toSorted();
  };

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

  it("is what the README lists for each template", async () => {
    const readme = await readFile(
      new URL("../README.md", import.meta.url),
      "utf-8"
    );

    const listed = [
      ...readme.matchAll(
        /^\| `(?<template>\w+)` \| .* \| (?<fields>.*) \|$/gmu
      ),
    ].map(({ groups }) => [
      groups?.template,
      (groups?.fields ?? "").replaceAll("`", "").split(", ").toSorted(),
    ]);

    expect(listed).toEqual(
      TEMPLATE_IDS.map((template) => [template, dataFields(template)])
    );
  });
});
