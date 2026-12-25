import { beforeEach, describe, expect, it } from "vitest";

import {
  deleteSplitCookie,
  readSplitCookie,
  writeSplitCookie,
} from "./split-cookie";

/** What a browser keeps of one cookie, its name and value together. */
const BROWSER_COOKIE_BYTES = 4096;

const NAME = "__Host-publira_waiting";

const HOST_ATTRIBUTES = { path: "/", secure: true } as const;

const ATTRIBUTES = {
  ...HOST_ATTRIBUTES,
  httpOnly: true,
  maxAge: 600,
  sameSite: "none",
} as const;

type Writer = Parameters<typeof writeSplitCookie>[0];

const jar = new Map<string, string>();
const written: Parameters<Writer["set"]>[0][] = [];
const deleted: Parameters<Writer["delete"]>[0][] = [];

const cookies = {
  delete: (cookie: Parameters<Writer["delete"]>[0]) => {
    deleted.push(cookie);
    jar.delete(cookie.name);
  },
  get: (name: string) => {
    const value = jar.get(name);

    return value === undefined ? undefined : { value };
  },
  set: (cookie: Parameters<Writer["set"]>[0]) => {
    written.push(cookie);
    jar.set(cookie.name, cookie.value);
  },
};

const write = (value: string): boolean =>
  writeSplitCookie(cookies, { ...ATTRIBUTES, name: NAME, value });

beforeEach(() => {
  jar.clear();
  written.length = 0;
  deleted.length = 0;
});

describe("a cookie that may need a second part", () => {
  it("stays in one cookie while its value fits", () => {
    expect(write("short")).toBe(true);
    expect([...jar]).toEqual([[NAME, "short"]]);
    expect(readSplitCookie(cookies, NAME)).toBe("short");
  });

  it("continues in a second one, each within what a browser keeps", () => {
    const value = `${"a".repeat(3500)}${"b".repeat(3500)}`;

    expect(write(value)).toBe(true);
    expect([...jar.keys()]).toEqual([NAME, `${NAME}_2`]);

    for (const [name, part] of jar) {
      expect(name.length + part.length).toBeLessThan(BROWSER_COOKIE_BYTES);
    }

    expect(written).toEqual([
      expect.objectContaining(ATTRIBUTES),
      expect.objectContaining(ATTRIBUTES),
    ]);
    expect(readSplitCookie(cookies, NAME)).toBe(value);
  });

  it("leaves nothing of a longer value kept before it", () => {
    write("a".repeat(5000));
    write("short");

    expect(readSplitCookie(cookies, NAME)).toBe("short");
  });

  it("refuses a value too large for both and drops the one kept before it", () => {
    write("a".repeat(5000));

    expect(write("b".repeat(7001))).toBe(false);
    expect(jar.size).toBe(0);
    expect(readSplitCookie(cookies, NAME)).toBe("");
  });

  it("is deleted in both parts, with the attributes a browser asks for", () => {
    write("a".repeat(5000));
    deleteSplitCookie(cookies, { ...HOST_ATTRIBUTES, name: NAME });

    expect(jar.size).toBe(0);
    expect(deleted).toEqual([
      { ...HOST_ATTRIBUTES, name: NAME },
      { ...HOST_ATTRIBUTES, name: `${NAME}_2` },
    ]);
  });
});
