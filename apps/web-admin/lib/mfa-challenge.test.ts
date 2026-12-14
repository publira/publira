import { encryptPayload } from "@publira/web-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDeleteCookie, mockGetCookie, mockSetCookie } = vi.hoisted(() => ({
  mockDeleteCookie: vi.fn(),
  mockGetCookie: vi.fn(),
  mockSetCookie: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      delete: mockDeleteCookie,
      get: mockGetCookie,
      set: mockSetCookie,
    }),
}));

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const instantFromNow = (seconds: number): string =>
  Temporal.Now.instant().add({ seconds }).toString();

const challenge = () => ({
  challengeToken: "challenge-token",
  expiresAt: instantFromNow(300),
  kind: "verify" as const,
  methods: ["totp" as const],
  nextPath: "/series",
  tenantId: TENANT_ID,
});

// `Date.parse` reads a deadline without an offset as local time, so a far-off
// one is still ahead whichever zone the test runs in; only the console's own
// check that the expiry is an instant tells it apart from a valid one.
const EXPIRY_WITHOUT_OFFSET = "2999-01-01T00:00:00";

const sealed = <TPayload>(payload: TPayload): Promise<string> =>
  encryptPayload(payload, PUBLIRA_AUTH_SECRET, "admin-mfa-challenge");

describe("readMfaChallenge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  it("returns the challenge the console sealed", async () => {
    const stored = challenge();
    mockGetCookie.mockReturnValue({ value: await sealed(stored) });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toEqual(stored);
  });

  it("reports no challenge when the cookie is absent", async () => {
    // A `vi.fn()` with no implementation answers what an absent cookie does.
    mockGetCookie.mockReset();

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toBeNull();
  });

  it("reports no challenge once the challenge has run out", async () => {
    mockGetCookie.mockReturnValue({
      value: await sealed({ ...challenge(), expiresAt: instantFromNow(-1) }),
    });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toBeNull();
  });

  it("rejects a payload that is sealed but not a challenge", async () => {
    mockGetCookie.mockReturnValue({
      value: await sealed({ accessToken: "a-session", expiresAt: "later" }),
    });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toBeNull();
  });

  it("rejects a challenge whose expiry is not an instant", async () => {
    mockGetCookie.mockReturnValue({
      value: await sealed({ ...challenge(), expiresAt: EXPIRY_WITHOUT_OFFSET }),
    });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toBeNull();
  });

  it("rejects a challenge naming a kind this console has no screen for", async () => {
    mockGetCookie.mockReturnValue({
      value: await sealed({ ...challenge(), kind: "sms" }),
    });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toBeNull();
  });

  it("reads a challenge sealed before the methods were stored as naming none", async () => {
    const withoutMethods = {
      challengeToken: "challenge-token",
      expiresAt: instantFromNow(300),
      kind: "verify",
      nextPath: "/series",
      tenantId: TENANT_ID,
    };

    mockGetCookie.mockReturnValue({ value: await sealed(withoutMethods) });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toEqual({
      ...withoutMethods,
      methods: [],
    });
  });

  it("sanitizes the return path a stored challenge carries", async () => {
    mockGetCookie.mockReturnValue({
      value: await sealed({
        ...challenge(),
        nextPath: "//evil.example.com",
      }),
    });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toMatchObject({ nextPath: "/" });
  });

  it("rejects a cookie sealed with another key", async () => {
    mockGetCookie.mockReturnValue({
      value: await encryptPayload(
        challenge(),
        "another-secret-long-enough-to-key-a256gcm-0",
        "admin-mfa-challenge"
      ),
    });

    const { readMfaChallenge } = await import("./mfa-challenge");

    await expect(readMfaChallenge()).resolves.toBeNull();
  });
});

describe("writeMfaChallenge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  it("writes a cookie the browser cannot read, expiring with the challenge", async () => {
    const { MFA_CHALLENGE_COOKIE_NAME, readMfaChallenge, writeMfaChallenge } =
      await import("./mfa-challenge");

    const stored = challenge();

    await writeMfaChallenge(stored);

    const written = mockSetCookie.mock.calls[0]?.[0];
    expect(written).toMatchObject({
      httpOnly: true,
      name: MFA_CHALLENGE_COOKIE_NAME,
      path: "/",
      sameSite: "lax",
    });
    expect(written.expires.getTime()).toBe(
      Temporal.Instant.from(stored.expiresAt).epochMilliseconds
    );

    // What was written is what a later request reads back.
    mockGetCookie.mockReturnValue({ value: written.value });
    await expect(readMfaChallenge()).resolves.toEqual(stored);
  });

  it("refuses to store a challenge whose expiry is not an instant", async () => {
    const { writeMfaChallenge } = await import("./mfa-challenge");

    await expect(
      writeMfaChallenge({ ...challenge(), expiresAt: EXPIRY_WITHOUT_OFFSET })
    ).rejects.toThrow("mfa challenge expiry is not an instant");
    expect(mockSetCookie).not.toHaveBeenCalled();
  });
});

describe("finishMfaChallenge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  it("keeps where the login was heading and drops the spent token", async () => {
    const { finishMfaChallenge, readMfaChallenge, readStoredMfaChallenge } =
      await import("./mfa-challenge");

    const stored = challenge();

    await finishMfaChallenge(stored);

    const written = mockSetCookie.mock.calls[0]?.[0];
    mockGetCookie.mockReturnValue({ value: written.value });
    await expect(readStoredMfaChallenge()).resolves.toEqual({
      expiresAt: stored.expiresAt,
      finished: true,
      kind: stored.kind,
      methods: stored.methods,
      nextPath: stored.nextPath,
      tenantId: stored.tenantId,
    });
    // Nothing is left for an Action to spend.
    await expect(readMfaChallenge()).resolves.toBeNull();
  });
});

describe("clearMfaChallenge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  it("deletes the challenge cookie", async () => {
    const { MFA_CHALLENGE_COOKIE_NAME, clearMfaChallenge } =
      await import("./mfa-challenge");

    await clearMfaChallenge();

    expect(mockDeleteCookie).toHaveBeenCalledWith({
      name: MFA_CHALLENGE_COOKIE_NAME,
      path: "/",
      secure: false,
    });
  });
});
