import { Code, ConnectError } from "@publira/api-client/errors";
import {
  encryptSessionPayload,
  proveSessionRejection,
} from "@publira/web-session";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  buildLoginPath,
  buildLoginUrl,
  buildReturnToPath,
  hasActivePlatformSessionCookie,
  isSessionRevokedRedirect,
  isUnauthenticatedError,
  rethrowUnauthenticatedRpcError,
  sanitizeRedirectPath,
} from "./auth-shared";

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";

describe("sanitizeRedirectPath", () => {
  it("keeps same-origin paths unchanged", () => {
    expect(sanitizeRedirectPath("/tenants?token=abc")).toBe(
      "/tenants?token=abc"
    );
  });

  it("normalizes external destinations to the console root", () => {
    // Browsers can read `/\evil.example` as the protocol-relative form.
    expect(sanitizeRedirectPath("https://evil.example")).toBe("/");
    expect(sanitizeRedirectPath("//evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\\evil.example")).toBe("/");
    expect(sanitizeRedirectPath(null)).toBe("/");
  });

  it("normalizes paths a browser resolves to another origin", () => {
    // URL parsers drop a tab or a line break, so each of these becomes
    // `//evil.example`.
    expect(sanitizeRedirectPath("/\t/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\n/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\r/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/tenants\\evil.example")).toBe("/");
  });

  it("does not return to /login itself", () => {
    expect(sanitizeRedirectPath("/login?next=%2Ftenants")).toBe("/");
  });
});

describe("buildLoginPath", () => {
  it("sanitizes and adds the return destination", () => {
    expect(buildLoginPath("/tenants?token=abc")).toBe(
      "/login?next=%2Ftenants%3Ftoken%3Dabc"
    );
    expect(buildLoginPath("https://evil.example")).toBe("/login?next=%2F");
  });

  it("adds a marker only when caused by expiry", () => {
    expect(buildLoginPath("/tenants", { revoked: true })).toBe(
      "/login?next=%2Ftenants&reason=session_revoked"
    );
  });

  it("carries the rejection proof only beside the marker", () => {
    expect(
      buildLoginPath("/tenants", {
        revoked: true,
        sessionRejectionProof: "mac",
      })
    ).toBe("/login?next=%2Ftenants&reason=session_revoked&proof=mac");
    expect(buildLoginPath("/tenants", { sessionRejectionProof: "mac" })).toBe(
      "/login?next=%2Ftenants"
    );
  });
});

describe("buildReturnToPath / buildLoginUrl", () => {
  it("uses the return destination with its query string", () => {
    const requestUrl = new URL("https://platform.example.com/users?status=x");

    expect(buildReturnToPath(requestUrl)).toBe("/users?status=x");
    expect(buildLoginUrl(requestUrl).toString()).toBe(
      "https://platform.example.com/login?next=%2Fusers%3Fstatus%3Dx"
    );
  });

  it("uses the console root as the return destination from /login", () => {
    const requestUrl = new URL("https://platform.example.com/login?next=%2Fa");

    expect(buildLoginUrl(requestUrl).searchParams.get("next")).toBe("/");
  });
});

/** A `/login` URL with `query`, as a link or a redirect would spell it. */
const revokedRedirectUrl = (query: Record<string, string>) =>
  new URL(
    `https://platform.example.com/login?${new URLSearchParams(query).toString()}`
  );

describe("isSessionRevokedRedirect", () => {
  const COOKIE = "sealed-session-cookie";

  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", PUBLIRA_AUTH_SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("matches the redirect that proves this cookie was rejected", async () => {
    const proof = await proveSessionRejection(COOKIE, PUBLIRA_AUTH_SECRET);

    await expect(
      isSessionRevokedRedirect(
        revokedRedirectUrl({ proof, reason: "session_revoked" }),
        COOKIE
      )
    ).resolves.toBe(true);
  });

  it("does not match the reason alone, which anyone can write", async () => {
    await expect(
      isSessionRevokedRedirect(
        revokedRedirectUrl({ reason: "session_revoked" }),
        COOKIE
      )
    ).resolves.toBe(false);
  });

  it("does not match a proof made for another cookie", async () => {
    const proof = await proveSessionRejection(
      "an-earlier-cookie",
      PUBLIRA_AUTH_SECRET
    );

    await expect(
      isSessionRevokedRedirect(
        revokedRedirectUrl({ proof, reason: "session_revoked" }),
        COOKIE
      )
    ).resolves.toBe(false);
  });

  it("does not match a proof under another reason", async () => {
    const proof = await proveSessionRejection(COOKIE, PUBLIRA_AUTH_SECRET);

    await expect(
      isSessionRevokedRedirect(
        revokedRedirectUrl({ proof, reason: "other" }),
        COOKIE
      )
    ).resolves.toBe(false);
    await expect(
      isSessionRevokedRedirect(revokedRedirectUrl({ proof }), COOKIE)
    ).resolves.toBe(false);
  });
});

describe("isUnauthenticatedError / rethrowUnauthenticatedRpcError", () => {
  it("treats only Unauthenticated as requiring reauthentication", () => {
    const rejected = new ConnectError("invalid token", Code.Unauthenticated);
    const businessError = new ConnectError("bad input", Code.InvalidArgument);

    expect(isUnauthenticatedError(rejected)).toBe(true);
    expect(isUnauthenticatedError(businessError)).toBe(false);

    expect(() => rethrowUnauthenticatedRpcError(rejected)).toThrow(rejected);
    expect(() => rethrowUnauthenticatedRpcError(businessError)).not.toThrow();
  });
});

const sealed = (expiresAt: string): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "header.payload.signature", expiresAt },
    PUBLIRA_AUTH_SECRET,
    { purpose: "platform-session" }
  );

describe("hasActivePlatformSessionCookie", () => {
  // `process.env` is shared by every file in the same Vitest worker, so the
  // secret has to be put back or a later file inherits it.
  let originalAuthSecret: string | undefined;

  beforeAll(() => {
    originalAuthSecret = process.env.PUBLIRA_AUTH_SECRET;
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  afterAll(() => {
    if (originalAuthSecret === undefined) {
      delete process.env.PUBLIRA_AUTH_SECRET;

      return;
    }

    process.env.PUBLIRA_AUTH_SECRET = originalAuthSecret;
  });

  it("accepts only decryptable, unexpired cookies as valid", async () => {
    const active = await sealed(
      Temporal.Now.instant().add({ minutes: 5 }).toString()
    );

    const expired = await sealed(
      Temporal.Now.instant().subtract({ minutes: 1 }).toString()
    );

    await expect(hasActivePlatformSessionCookie(active)).resolves.toBe(true);
    await expect(hasActivePlatformSessionCookie(expired)).resolves.toBe(false);
    await expect(hasActivePlatformSessionCookie("not-a-session")).resolves.toBe(
      false
    );
    await expect(hasActivePlatformSessionCookie("  ")).resolves.toBe(false);
    await expect(hasActivePlatformSessionCookie()).resolves.toBe(false);
  });

  it("does not accept a session another app sealed under the same secret", async () => {
    const tenantSession = await encryptSessionPayload(
      {
        accessToken: "header.payload.signature",
        expiresAt: Temporal.Now.instant().add({ minutes: 5 }).toString(),
      },
      PUBLIRA_AUTH_SECRET,
      {
        purpose: "admin-session",
        tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }
    );

    await expect(hasActivePlatformSessionCookie(tenantSession)).resolves.toBe(
      false
    );
  });
});
