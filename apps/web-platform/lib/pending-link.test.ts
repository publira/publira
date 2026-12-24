import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPendingLink,
  readPendingLink,
  writePendingLink,
} from "./pending-link";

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

  it("is gone once cleared", async () => {
    await writePendingLink(identityWith("token"), "session-a");
    await clearPendingLink();

    await expect(readPendingLink("session-a")).resolves.toBeNull();
  });
});
