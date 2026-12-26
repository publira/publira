import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  decryptPayload,
  decryptSessionPayload,
  encryptPayload,
  encryptSessionPayload,
  hasActiveSessionCookie,
  isSessionExpired,
  loginDeviceCookie,
  proveSessionRejection,
  resolveAuthSecret,
  sessionCookieOptions,
  toCookieExpires,
  toLoginDevice,
  verifySessionRejection,
} from "./index";

const SECRET = "test-secret-value-that-is-long-enough-000000";

const TENANT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const ADMIN_A = { purpose: "admin-session", tenantId: TENANT_A } as const;
const PLATFORM = { purpose: "platform-session" } as const;

// Fixed points rather than an offset from the host clock: the JWE carries the
// expiry as an opaque string, and `isSessionExpired` takes `now` explicitly.
const AT_NOW = "2027-01-15T08:00:00.000Z";
const NOW = Temporal.Instant.from(AT_NOW);
const PAST = "2027-01-15T07:59:59.000Z";
const FUTURE = "2027-01-15T08:01:00.000Z";

// No argument means "not set at all", which has no fallback to land on.
const setSecret = (value?: string) => {
  if (value === undefined) {
    delete process.env.PUBLIRA_AUTH_SECRET;

    return;
  }

  process.env.PUBLIRA_AUTH_SECRET = value;
};

describe("web-session", () => {
  it("seals a session with the tenant of its audience, and opens it for that audience", async () => {
    const session = { accessToken: "token-abc", expiresAt: FUTURE };

    const sealed = await encryptSessionPayload(session, SECRET, ADMIN_A);

    await expect(
      decryptSessionPayload(sealed, SECRET, ADMIN_A)
    ).resolves.toEqual({ ...session, tenantId: TENANT_A });
  });

  it("seals a platform session with no tenant", async () => {
    const session = { accessToken: "token-abc", expiresAt: FUTURE };

    const sealed = await encryptSessionPayload(session, SECRET, PLATFORM);

    await expect(
      decryptPayload(sealed, SECRET, "platform-session")
    ).resolves.toEqual(session);
    await expect(
      decryptSessionPayload(sealed, SECRET, PLATFORM)
    ).resolves.toEqual(session);
  });

  it("does not open a session issued on one tenant for another", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "token-abc", expiresAt: FUTURE },
      SECRET,
      ADMIN_A
    );

    await expect(
      decryptSessionPayload(sealed, SECRET, {
        purpose: "admin-session",
        tenantId: TENANT_B,
      })
    ).resolves.toBeNull();
    await expect(
      decryptSessionPayload(sealed, SECRET, {
        purpose: "admin-session",
        tenantId: "",
      })
    ).resolves.toBeNull();
  });

  it("does not open a session that names no tenant for a tenant's app", async () => {
    // Sealed under the right key, but carrying no tenant to compare.
    const sealed = await encryptPayload(
      { accessToken: "token-abc", expiresAt: FUTURE },
      SECRET,
      "admin-session"
    );

    await expect(
      decryptSessionPayload(sealed, SECRET, ADMIN_A)
    ).resolves.toBeNull();
  });

  it("does not open one app's session as another's, whatever the tenant", async () => {
    const session = { accessToken: "token-abc", expiresAt: FUTURE };

    const storefront = await encryptSessionPayload(session, SECRET, {
      purpose: "storefront-session",
      tenantId: TENANT_A,
    });

    await expect(
      decryptSessionPayload(storefront, SECRET, ADMIN_A)
    ).resolves.toBeNull();
    await expect(
      decryptSessionPayload(storefront, SECRET, PLATFORM)
    ).resolves.toBeNull();

    const admin = await encryptSessionPayload(session, SECRET, ADMIN_A);

    await expect(
      decryptSessionPayload(admin, SECRET, {
        purpose: "storefront-session",
        tenantId: TENANT_A,
      })
    ).resolves.toBeNull();
  });

  it("seals a payload of any shape, and hands it back unvalidated", async () => {
    // What web-admin's MFA challenge cookie carries: not a session, and the
    // caller is the one that decides whether the shape is acceptable.
    const payload = {
      challengeToken: "challenge-abc",
      expiresAt: FUTURE,
      kind: "verify",
    };

    const sealed = await encryptPayload(payload, SECRET, "admin-mfa-challenge");

    expect(sealed).not.toContain("challenge-abc");
    await expect(
      decryptPayload(sealed, SECRET, "admin-mfa-challenge")
    ).resolves.toEqual(payload);
  });

  it("reports a payload sealed with another key as no payload", async () => {
    const sealed = await encryptPayload(
      { kind: "verify" },
      "another-secret-long-enough-to-key-a256gcm-0",
      "admin-mfa-challenge"
    );

    await expect(
      decryptPayload(sealed, SECRET, "admin-mfa-challenge")
    ).resolves.toBeNull();
  });

  it("reports a sealed value altered by one character as no payload", async () => {
    const payload = { accessToken: "token-abc", expiresAt: FUTURE };

    const sealed = await encryptSessionPayload(payload, SECRET, PLATFORM);
    // Compact JWE: header.key.iv.ciphertext.tag. The character changed is in
    // the middle of the ciphertext, so the value still parses and only the
    // AES-GCM authentication tag stands between it and the payload.
    const parts = sealed.split(".");
    const ciphertext = parts[3] ?? "";
    const middle = Math.floor(ciphertext.length / 2);
    const replacement = ciphertext[middle] === "A" ? "B" : "A";
    parts[3] = `${ciphertext.slice(0, middle)}${replacement}${ciphertext.slice(middle + 1)}`;
    const tampered = parts.join(".");

    expect(tampered).not.toBe(sealed);
    await expect(
      decryptPayload(tampered, SECRET, "platform-session")
    ).resolves.toBeNull();
    await expect(
      decryptSessionPayload(tampered, SECRET, PLATFORM)
    ).resolves.toBeNull();
  });

  it.each([
    ["an empty access token", { accessToken: "", expiresAt: FUTURE }],
    ["an empty expiry", { accessToken: "token-abc", expiresAt: "" }],
  ])(
    "reports a session sealed with %s as no session",
    async (_label, payload) => {
      const sealed = await encryptSessionPayload(payload, SECRET, PLATFORM);

      // Sealed under the right key and purpose: the value opens, and only the
      // shape check refuses it.
      await expect(
        decryptPayload(sealed, SECRET, "platform-session")
      ).resolves.toEqual(payload);
      await expect(
        decryptSessionPayload(sealed, SECRET, PLATFORM)
      ).resolves.toBeNull();
    }
  );

  it("keys the cookie with every byte of the secret", async () => {
    // Both are longer than the 32-byte key and agree on their first 48 bytes,
    // so a key taken from a prefix of the secret would open either's cookies.
    const secret = `${"a".repeat(48)}-before-rotation`;
    const rotated = `${"a".repeat(48)}-after-rotation`;
    const payload = { accessToken: "token-abc", expiresAt: FUTURE };

    const sealed = await encryptSessionPayload(payload, secret, PLATFORM);

    await expect(
      decryptSessionPayload(sealed, secret, PLATFORM)
    ).resolves.toEqual(payload);
    await expect(
      decryptSessionPayload(sealed, rotated, PLATFORM)
    ).resolves.toBeNull();
  });

  it("does not open a value sealed for one purpose as another", async () => {
    const payload = { accessToken: "token-abc", expiresAt: FUTURE };

    const sealed = await encryptPayload(
      payload,
      SECRET,
      "storefront-mfa-challenge"
    );

    await expect(
      decryptPayload(sealed, SECRET, "storefront-pending-sign-up")
    ).resolves.toBeNull();
    await expect(
      decryptPayload(sealed, SECRET, "admin-mfa-challenge")
    ).resolves.toBeNull();
    // Shaped like a session, and still not one.
    await expect(
      decryptSessionPayload(sealed, SECRET, PLATFORM)
    ).resolves.toBeNull();
  });

  it("rejects a secret too short to key A256GCM", async () => {
    const payload = {
      accessToken: "token-abc",
      expiresAt: FUTURE,
    };

    const sealed = await encryptSessionPayload(payload, SECRET, PLATFORM);

    expect(() => encryptSessionPayload(payload, "too-short", PLATFORM)).toThrow(
      /at least 32 bytes/u
    );
    // Not `null`: an unusable key must not be reported as "no session".
    await expect(
      decryptSessionPayload(sealed, "too-short", PLATFORM)
    ).rejects.toThrow(/at least 32 bytes/u);
  });

  it("detects expired sessions", () => {
    expect(isSessionExpired(PAST, NOW)).toBe(true);
    expect(isSessionExpired(FUTURE, NOW)).toBe(false);
  });

  it("reads an expiry with an offset as the instant it names", () => {
    expect(isSessionExpired("2027-01-15T16:59:59+09:00", NOW)).toBe(true);
    expect(isSessionExpired("2027-01-15T03:00:01-05:00", NOW)).toBe(false);
  });

  it("treats a session as expired at the instant it ends", () => {
    expect(isSessionExpired(AT_NOW, NOW)).toBe(true);
  });

  it("treats an expiry it cannot read as expired", () => {
    expect(isSessionExpired("next month", NOW)).toBe(true);
  });

  it("treats a date-time without an offset as expired, however far ahead", () => {
    expect(isSessionExpired("2099-01-15T08:00:00", NOW)).toBe(true);
  });

  describe("resolveAuthSecret", () => {
    const original = process.env.PUBLIRA_AUTH_SECRET;

    afterEach(() => {
      setSecret(original);
    });

    it("returns the configured secret, trimmed", () => {
      setSecret(`  ${SECRET}  `);

      expect(resolveAuthSecret()).toBe(SECRET);
    });

    it("throws when the variable is unset", () => {
      setSecret();

      expect(() => resolveAuthSecret()).toThrow(/PUBLIRA_AUTH_SECRET/u);
    });

    it("throws instead of falling back to a built-in secret", () => {
      setSecret("");

      expect(() => resolveAuthSecret()).toThrow(/PUBLIRA_AUTH_SECRET/u);
    });

    it("throws when the value is shorter than 32 bytes", () => {
      setSecret("short-secret");

      expect(() => resolveAuthSecret()).toThrow(/at least 32 bytes/u);
    });

    it("reads the file PUBLIRA_AUTH_SECRET_FILE names", () => {
      const directory = mkdtempSync(path.join(tmpdir(), "web-session-"));
      const file = path.join(directory, "auth-secret");

      writeFileSync(file, `${SECRET}\n`, { mode: 0o600 });
      setSecret();
      vi.stubEnv("PUBLIRA_AUTH_SECRET_FILE", file);

      try {
        expect(resolveAuthSecret()).toBe(SECRET);
      } finally {
        vi.unstubAllEnvs();
        rmSync(directory, { force: true, recursive: true });
      }
    });

    it("refuses the variable and the file together", () => {
      setSecret(SECRET);
      vi.stubEnv("PUBLIRA_AUTH_SECRET_FILE", "/run/secrets/auth-secret");

      try {
        expect(() => resolveAuthSecret()).toThrow(
          /PUBLIRA_AUTH_SECRET and PUBLIRA_AUTH_SECRET_FILE are both set/u
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("measures a non-ASCII secret in bytes, not code units", () => {
      // 12 characters, 36 UTF-8 bytes: long enough to key A256GCM.
      setSecret("あいうえおかきくけこさし");

      expect(resolveAuthSecret()).toBe("あいうえおかきくけこさし");
    });
  });

  describe("sessionCookieOptions", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("uses the required production cookie policy and preserves the expiry", () => {
      const expiresAt = new Date("2027-01-15T08:01:00.000Z");
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "https");

      expect(sessionCookieOptions(expiresAt)).toEqual({
        expires: expiresAt,
        httpOnly: true,
        path: "/",
        sameSite: "lax",
        secure: true,
      });
    });

    it("allows HTTP cookies outside production", () => {
      vi.stubEnv("NODE_ENV", "development");

      expect(sessionCookieOptions(new Date(FUTURE)).secure).toBe(false);
    });

    it("allows HTTP cookies on an install readers open over plain HTTP", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "http");

      expect(sessionCookieOptions(new Date(FUTURE)).secure).toBe(false);
    });
  });

  describe("toLoginDevice", () => {
    it("keeps the token and reads its expiry as an instant", () => {
      expect(
        toLoginDevice({ expiresAt: FUTURE, token: " device-token " })
      ).toEqual({
        expiresAt: Temporal.Instant.from(FUTURE),
        token: "device-token",
      });
    });

    it("answers null for a response that carries no device", () => {
      expect(toLoginDevice(undefined)).toBeNull();
    });

    it("answers null for an empty token", () => {
      expect(toLoginDevice({ expiresAt: FUTURE, token: "  " })).toBeNull();
    });

    it("answers null for an expiry that is not an instant", () => {
      expect(
        toLoginDevice({ expiresAt: "next month", token: "device-token" })
      ).toBeNull();
      expect(
        toLoginDevice({ expiresAt: "", token: "device-token" })
      ).toBeNull();
    });
  });

  describe("loginDeviceCookie", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("writes the token under the session cookie's attributes, expiring with the device", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "https");

      expect(
        loginDeviceCookie("publira_example_login_device", {
          expiresAt: Temporal.Instant.from(FUTURE),
          token: "device-token",
        })
      ).toEqual({
        expires: new Date(FUTURE),
        httpOnly: true,
        name: "publira_example_login_device",
        path: "/",
        sameSite: "lax",
        secure: true,
        value: "device-token",
      });
    });
  });
});

describe("session rejection proof", () => {
  const COOKIE = "sealed-session-cookie";

  it("matches the cookie it was made for", async () => {
    const proof = await proveSessionRejection(COOKIE, SECRET);

    await expect(verifySessionRejection(proof, COOKIE, SECRET)).resolves.toBe(
      true
    );
  });

  it("does not match a cookie a later sign-in wrote", async () => {
    const proof = await proveSessionRejection(COOKIE, SECRET);

    await expect(
      verifySessionRejection(proof, "sealed-after-sign-in", SECRET)
    ).resolves.toBe(false);
  });

  it("does not match under another secret", async () => {
    const proof = await proveSessionRejection(COOKIE, `${SECRET}-other`);

    await expect(verifySessionRejection(proof, COOKIE, SECRET)).resolves.toBe(
      false
    );
  });

  it.each([
    ["an empty proof", ""],
    ["a word anyone can write", "session_revoked"],
    ["a value that is not base64url", "not base64url!"],
  ])("refuses %s", async (_label, proof) => {
    await expect(verifySessionRejection(proof, COOKIE, SECRET)).resolves.toBe(
      false
    );
  });

  it("refuses to match an empty cookie", async () => {
    const proof = await proveSessionRejection("", SECRET);

    await expect(verifySessionRejection(proof, "", SECRET)).resolves.toBe(
      false
    );
  });

  it("rejects a secret too short to key it", async () => {
    await expect(proveSessionRejection(COOKIE, "short")).rejects.toThrow(
      /at least 32 bytes/u
    );
    await expect(
      verifySessionRejection("proof", COOKIE, "short")
    ).rejects.toThrow(/at least 32 bytes/u);
  });
});

describe("toCookieExpires", () => {
  it("keeps the instant", () => {
    const expiresAt = Temporal.Instant.from("2026-10-01T00:00:00.123Z");

    expect(toCookieExpires(expiresAt).toISOString()).toBe(
      "2026-10-01T00:00:00.123Z"
    );
  });
});

const sealedForAdmin = (expiresAt: Temporal.Instant): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "access-token", expiresAt: expiresAt.toString() },
    SECRET,
    ADMIN_A
  );

describe("hasActiveSessionCookie", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("accepts a cookie sealed for the audience that has not expired", async () => {
    const active = await sealedForAdmin(
      Temporal.Now.instant().add({ minutes: 5 })
    );

    await expect(hasActiveSessionCookie(active, ADMIN_A)).resolves.toBe(true);
    await expect(hasActiveSessionCookie(active, PLATFORM)).resolves.toBe(false);
    await expect(
      hasActiveSessionCookie(active, { ...ADMIN_A, tenantId: TENANT_B })
    ).resolves.toBe(false);
  });

  it("refuses an expired, unreadable, or missing cookie", async () => {
    const expired = await sealedForAdmin(
      Temporal.Now.instant().subtract({ minutes: 1 })
    );

    await expect(hasActiveSessionCookie(expired, ADMIN_A)).resolves.toBe(false);
    await expect(hasActiveSessionCookie("garbage", ADMIN_A)).resolves.toBe(
      false
    );
    await expect(hasActiveSessionCookie("  ", ADMIN_A)).resolves.toBe(false);
    await expect(hasActiveSessionCookie(undefined, ADMIN_A)).resolves.toBe(
      false
    );
    await expect(hasActiveSessionCookie(null, ADMIN_A)).resolves.toBe(false);
  });
});
