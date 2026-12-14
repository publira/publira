import { Code, ConnectError } from "@publira/api-client/errors";
import type { SessionAudience } from "@publira/web-session";
import {
  encryptSessionPayload,
  proveSessionRejection,
} from "@publira/web-session";
import {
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
  hasActiveAdminSessionCookie,
  isSessionRevokedRedirect,
  isUnauthenticatedError,
  rethrowUnauthenticatedRpcError,
  sanitizeRedirectPath,
} from "./admin-auth-shared";

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const ADMIN_SESSION: SessionAudience = {
  purpose: "admin-session",
  tenantId: TENANT_ID,
};

const sealedCookie = (
  expiresAt: string,
  audience: SessionAudience = ADMIN_SESSION
): Promise<string> =>
  encryptSessionPayload(
    { expiresAt, accessToken: "header.payload.signature" },
    PUBLIRA_AUTH_SECRET,
    audience
  );

describe("sanitizeRedirectPath", () => {
  it("allows internal paths", () => {
    expect(sanitizeRedirectPath("/series")).toBe("/series");
    expect(sanitizeRedirectPath("/settings?tab=theme")).toBe(
      "/settings?tab=theme"
    );
  });

  it("rejects empty, external, and login paths", () => {
    expect(sanitizeRedirectPath("")).toBe("/");
    expect(sanitizeRedirectPath("https://example.com")).toBe("/");
    expect(sanitizeRedirectPath("//evil.example.com")).toBe("/");
    // Browsers read `/\evil.example` as the protocol-relative form.
    expect(sanitizeRedirectPath("/\\evil.example.com")).toBe("/");
    expect(sanitizeRedirectPath("/login")).toBe("/");
    expect(sanitizeRedirectPath("/login?next=/series")).toBe("/");
  });

  it("rejects paths a browser resolves to another origin", () => {
    // URL parsers drop a tab or a line break, so each of these becomes
    // `//evil.example`.
    expect(sanitizeRedirectPath("/\t/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\n/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\r/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/series\\evil.example")).toBe("/");
  });
});

describe("buildLoginPath", () => {
  it("carries the sanitized return path", () => {
    expect(buildLoginPath("/series?token=abc")).toBe(
      "/login?next=%2Fseries%3Ftoken%3Dabc"
    );
  });

  it("marks a redirect a rejected session produced", () => {
    expect(buildLoginPath("/series", { revoked: true })).toBe(
      "/login?next=%2Fseries&reason=session_revoked"
    );
  });

  it("carries the rejection proof only beside the marker", () => {
    expect(
      buildLoginPath("/series", {
        revoked: true,
        sessionRejectionProof: "mac",
      })
    ).toBe("/login?next=%2Fseries&reason=session_revoked&proof=mac");
    expect(buildLoginPath("/series", { sessionRejectionProof: "mac" })).toBe(
      "/login?next=%2Fseries"
    );
  });
});

/** A `/login` URL with `query`, as a link or a redirect would spell it. */
const revokedRedirectUrl = (query: Record<string, string>) =>
  new URL(
    `https://admin.example.com/login?${new URLSearchParams(query).toString()}`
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

describe("buildReturnToPath / buildLoginUrl", () => {
  it("keeps the query string", () => {
    expect(
      buildReturnToPath(new URL("https://admin.example.com/series?draft=1"))
    ).toBe("/series?draft=1");
  });

  it("never sends the operator back to an external origin", () => {
    const loginUrl = buildLoginUrl(
      new URL("https://admin.example.com//evil.example.com")
    );

    expect(loginUrl.pathname).toBe("/login");
    expect(loginUrl.searchParams.get("next")).toBe("/");
  });
});

describe("isUnauthenticatedError / rethrowUnauthenticatedRpcError", () => {
  it("only a rejected session follows the re-authentication flow", () => {
    const unauthenticated = new ConnectError("nope", Code.Unauthenticated);
    const invalidArgument = new ConnectError("nope", Code.InvalidArgument);

    expect(isUnauthenticatedError(unauthenticated)).toBe(true);
    expect(isUnauthenticatedError(invalidArgument)).toBe(false);
    expect(isUnauthenticatedError(new Error("boom"))).toBe(false);

    expect(() => rethrowUnauthenticatedRpcError(unauthenticated)).toThrow(
      unauthenticated
    );
    expect(() => rethrowUnauthenticatedRpcError(invalidArgument)).not.toThrow();
  });
});

describe("hasActiveAdminSessionCookie", () => {
  beforeAll(() => {
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  it("accepts a cookie that decrypts and has not expired", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 5 }).toString()
    );

    await expect(hasActiveAdminSessionCookie(cookie, TENANT_ID)).resolves.toBe(
      true
    );
  });

  it("rejects a missing, undecryptable, or expired cookie", async () => {
    await expect(
      hasActiveAdminSessionCookie(undefined, TENANT_ID)
    ).resolves.toBe(false);
    await expect(hasActiveAdminSessionCookie("   ", TENANT_ID)).resolves.toBe(
      false
    );
    await expect(
      hasActiveAdminSessionCookie("not-a-session", TENANT_ID)
    ).resolves.toBe(false);

    const expired = await sealedCookie(
      Temporal.Now.instant().subtract({ minutes: 1 }).toString()
    );

    await expect(hasActiveAdminSessionCookie(expired, TENANT_ID)).resolves.toBe(
      false
    );
  });

  it("rejects a session issued on another tenant's console", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 5 }).toString()
    );

    await expect(
      hasActiveAdminSessionCookie(
        cookie,
        "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
      )
    ).resolves.toBe(false);
  });

  it("rejects a session the storefront sealed under the same secret", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 5 }).toString(),
      { purpose: "storefront-session", tenantId: TENANT_ID }
    );

    await expect(hasActiveAdminSessionCookie(cookie, TENANT_ID)).resolves.toBe(
      false
    );
  });
});
