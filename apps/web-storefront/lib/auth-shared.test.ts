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
  hasActivePublicSessionCookie,
  isSessionRevokedRedirect,
  isUnauthenticatedError,
  PUBLIC_SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
} from "./auth-shared";

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const STOREFRONT_SESSION: SessionAudience = {
  purpose: "storefront-session",
  tenantId: TENANT_ID,
};

const sealedCookie = (
  expiresAt: string,
  audience: SessionAudience = STOREFRONT_SESSION
): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "header.payload.signature", expiresAt },
    PUBLIRA_AUTH_SECRET,
    audience
  );

describe("web-storefront auth-shared", () => {
  beforeAll(() => {
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  it("Use the cookie name for public sessions", () => {
    expect(PUBLIC_SESSION_COOKIE_NAME).toBe("publira_web_storefront_auth");
  });

  it("buildLoginUrl inherits returnTo to regular /login", () => {
    const url = buildLoginUrl(
      new URL("https://example.com/ja/me?from=settings"),
      "ja",
      "ja"
    );

    expect(url.pathname).toBe("/login");
    // `returnTo` is stored with the locale prefix removed.
    expect(url.searchParams.get("returnTo")).toBe("/me?from=settings");
  });

  it("sanitizeRedirectPath rejects external URLs and login paths and drops locale", () => {
    expect(sanitizeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/en/dashboard")).toBe("/dashboard");
    expect(sanitizeRedirectPath("https://example.com")).toBe("/");
    expect(sanitizeRedirectPath("/login?returnTo=/dashboard")).toBe("/");
    // A locale-prefixed /login must not create a sign-in loop either.
    expect(sanitizeRedirectPath("/ja/login?returnTo=/dashboard")).toBe("/");
    expect(sanitizeRedirectPath(null)).toBe("/");
    expect(sanitizeRedirectPath("//evil.example.com")).toBe("/");
    expect(sanitizeRedirectPath("/\\evil.example.com")).toBe("/");
  });

  it("sanitizeRedirectPath refuses another origin uncovered by dropping the locale", () => {
    expect(sanitizeRedirectPath("/en/\\evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/en/en/\\evil.example")).toBe("/");
    // The login page and its Action each sanitize the value once.
    expect(
      sanitizeRedirectPath(sanitizeRedirectPath("/en/en/\\evil.example"))
    ).toBe("/");
  });

  it("sanitizeRedirectPath refuses a control character a URL parser would drop", () => {
    expect(sanitizeRedirectPath("/\t/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/en/\t/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\n/evil.example")).toBe("/");
  });

  it("sanitizeRedirectPath keeps a backslash in the query", () => {
    expect(sanitizeRedirectPath("/en/search?q=a\\b")).toBe("/search?q=a\\b");
  });

  it("buildLoginPath sanitizes returnTo and adds a reason only when it expires", () => {
    expect(buildLoginPath("ja", "ja", "/settings")).toBe(
      "/login?returnTo=%2Fsettings"
    );
    expect(buildLoginPath("en", "ja", "/settings")).toBe(
      "/en/login?returnTo=%2Fsettings"
    );
    expect(buildLoginPath("ja", "ja", "https://evil.example.com")).toBe(
      "/login?returnTo=%2F"
    );
    expect(buildLoginPath("ja", "ja", "/settings", { revoked: true })).toBe(
      "/login?returnTo=%2Fsettings&reason=session_revoked"
    );
  });

  it("buildLoginPath carries the rejection proof only beside the reason", () => {
    expect(
      buildLoginPath("ja", "ja", "/settings", {
        revoked: true,
        sessionRejectionProof: "mac",
      })
    ).toBe("/login?returnTo=%2Fsettings&reason=session_revoked&proof=mac");
    expect(
      buildLoginPath("ja", "ja", "/settings", { sessionRejectionProof: "mac" })
    ).toBe("/login?returnTo=%2Fsettings");
  });

  it("isUnauthenticatedError treats only Unauthenticated as re-authentication", () => {
    expect(
      isUnauthenticatedError(new ConnectError("nope", Code.Unauthenticated))
    ).toBe(true);
    // A wrong password is invalid_argument, so it stays a form error.
    expect(
      isUnauthenticatedError(new ConnectError("bad", Code.InvalidArgument))
    ).toBe(false);
    expect(isUnauthenticatedError(new Error("boom"))).toBe(false);
  });

  describe("hasActivePublicSessionCookie", () => {
    it("Only cookies that can be decrypted and have not expired are considered valid.", async () => {
      const active = await sealedCookie(
        Temporal.Now.instant().add({ minutes: 1 }).toString()
      );

      await expect(
        hasActivePublicSessionCookie(active, TENANT_ID)
      ).resolves.toBe(true);
    });

    it("rejects a session issued on another tenant's site", async () => {
      const active = await sealedCookie(
        Temporal.Now.instant().add({ minutes: 1 }).toString()
      );

      await expect(
        hasActivePublicSessionCookie(
          active,
          "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        )
      ).resolves.toBe(false);
    });

    it("rejects a session the console sealed under the same secret", async () => {
      const active = await sealedCookie(
        Temporal.Now.instant().add({ minutes: 1 }).toString(),
        { purpose: "admin-session", tenantId: TENANT_ID }
      );

      await expect(
        hasActivePublicSessionCookie(active, TENANT_ID)
      ).resolves.toBe(false);
    });

    it("Considers expired, decryption failed, and empty as invalid.", async () => {
      const expired = await sealedCookie(
        Temporal.Now.instant().subtract({ minutes: 1 }).toString()
      );

      await expect(
        hasActivePublicSessionCookie(expired, TENANT_ID)
      ).resolves.toBe(false);
      await expect(
        hasActivePublicSessionCookie("garbage", TENANT_ID)
      ).resolves.toBe(false);
      await expect(hasActivePublicSessionCookie("  ", TENANT_ID)).resolves.toBe(
        false
      );
      await expect(
        hasActivePublicSessionCookie(undefined, TENANT_ID)
      ).resolves.toBe(false);
    });
  });
});

/** A `/login` URL with `query`, as a link or a redirect would spell it. */
const revokedRedirectUrl = (query: Record<string, string>) =>
  new URL(`https://example.com/login?${new URLSearchParams(query).toString()}`);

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
