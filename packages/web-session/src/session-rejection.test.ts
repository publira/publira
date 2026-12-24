import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { proveSessionRejection } from "./index";
import { isSessionRevokedRedirect } from "./session-rejection";

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";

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
