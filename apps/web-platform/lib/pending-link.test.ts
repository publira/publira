import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPendingLink,
  readPendingLink,
  writePendingLink,
} from "./pending-link";

/** What a browser keeps of one cookie, its name and value together. */
const BROWSER_COOKIE_BYTES = 4096;

const { cookieJar } = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    delete: ({ name }: { name: string }) => {
      cookieJar.delete(name);
    },
    get: (name: string) => {
      const value = cookieJar.get(name);

      return value === undefined ? undefined : { name, value };
    },
    set: ({ name, value }: { name: string; value: string }) => {
      cookieJar.set(name, value);
    },
  }),
}));

vi.mock("./sign-in-providers", () => ({ getSignInClients: vi.fn() }));

const idTokenOf = (claims: Record<string, string>): string =>
  `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;

const identityWith = (idToken: string) =>
  ({ idToken, nonce: "nonce", provider: "google" }) as const;

beforeEach(() => {
  cookieJar.clear();
  vi.stubEnv("PUBLIRA_AUTH_SECRET", "a".repeat(64));
});

describe("the account waiting to be linked", () => {
  it("is read back by the session that asked for it, with its address", async () => {
    const identity = identityWith(idTokenOf({ email: "op@example.com" }));
    await writePendingLink(identity, "session-a");

    await expect(readPendingLink("session-a")).resolves.toEqual({
      identity,
      email: "op@example.com",
    });
  });

  it("is not offered to another session in the same browser", async () => {
    await writePendingLink(identityWith("token"), "session-a");

    await expect(readPendingLink("session-b")).resolves.toBeNull();
  });

  it.each([["not-a-token"], [idTokenOf({ sub: "1" })]])(
    "is kept without an address when its token names none (%#)",
    async (idToken) => {
      await writePendingLink(identityWith(idToken), "session-a");

      await expect(readPendingLink("session-a")).resolves.toMatchObject({
        email: "",
      });
    }
  );

  it("is kept when its token outgrows a single cookie", async () => {
    const identity = identityWith(
      idTokenOf({ email: "op@example.com", groups: "g".repeat(2400) })
    );

    await expect(writePendingLink(identity, "session-a")).resolves.toBe(true);

    expect(cookieJar.size).toBe(2);

    for (const [name, value] of cookieJar) {
      expect(name.length + value.length).toBeLessThan(BROWSER_COOKIE_BYTES);
    }

    await expect(readPendingLink("session-a")).resolves.toEqual({
      identity,
      email: "op@example.com",
    });
  });

  it("leaves nothing of a larger account kept before it", async () => {
    await writePendingLink(identityWith("t".repeat(3200)), "session-a");
    await writePendingLink(identityWith("token"), "session-a");

    await expect(readPendingLink("session-a")).resolves.toMatchObject({
      identity: { idToken: "token" },
    });
  });

  it("is refused when its token is too large to keep, with any kept before it", async () => {
    await writePendingLink(identityWith("t".repeat(3200)), "session-a");

    await expect(
      writePendingLink(identityWith("t".repeat(8000)), "session-a")
    ).resolves.toBe(false);

    expect(cookieJar.size).toBe(0);
  });

  it.each([["token"], ["t".repeat(3200)]])(
    "is gone once cleared (%#)",
    async (idToken) => {
      await writePendingLink(identityWith(idToken), "session-a");
      await clearPendingLink();

      expect(cookieJar.size).toBe(0);
      await expect(readPendingLink("session-a")).resolves.toBeNull();
    }
  );
});
