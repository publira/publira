import { Code, ConnectError } from "@publira/api-client/errors";
import { afterEach, describe, expect, it, vi } from "vitest";

const { mockAgreeToLegalPages, mockGetMyLegalPageAgreements } = vi.hoisted(
  () => ({
    mockAgreeToLegalPages: vi.fn(),
    mockGetMyLegalPageAgreements: vi.fn(),
  })
);

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      agreeToLegalPages: mockAgreeToLegalPages,
      getMyLegalPageAgreements: mockGetMyLegalPageAgreements,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { authorization: `Bearer ${accessToken}` },
  }),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const terms = {
  slug: "/terms",
  title: "Terms of service",
  versionId: "v-terms",
};

const privacy = {
  slug: "/legal/privacy",
  title: "Privacy policy",
  versionId: "v-privacy",
};

const importModule = () => import("./legal-page-agreements");

describe("getOwedLegalPages", () => {
  it("lists each page the reader owes once, linked at its public path", async () => {
    mockGetMyLegalPageAgreements.mockResolvedValueOnce({
      privacyPage: privacy,
      termsPage: terms,
    });
    const { getOwedLegalPages } = await importModule();

    await expect(
      getOwedLegalPages(tenantId, "en", "access-token")
    ).resolves.toEqual([
      { href: "/terms", title: "Terms of service", versionId: "v-terms" },
      {
        href: "/legal/privacy",
        title: "Privacy policy",
        versionId: "v-privacy",
      },
    ]);
    expect(mockGetMyLegalPageAgreements).toHaveBeenCalledWith(
      { locale: "en", tenant: { tenantId } },
      { headers: { authorization: "Bearer access-token" } }
    );
  });

  it("lists a page named for both roles once", async () => {
    mockGetMyLegalPageAgreements.mockResolvedValueOnce({
      privacyPage: terms,
      termsPage: terms,
    });
    const { getOwedLegalPages } = await importModule();

    await expect(
      getOwedLegalPages(tenantId, "en", "access-token")
    ).resolves.toHaveLength(1);
  });

  it("asks nothing of a browser holding no session", async () => {
    const { getOwedLegalPages } = await importModule();

    await expect(getOwedLegalPages(tenantId, "en", "")).resolves.toEqual([]);
    expect(mockGetMyLegalPageAgreements).not.toHaveBeenCalled();
  });
});

describe("readLegalPageAgreementExemptPaths", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("leaves a reader who owes pages on those pages and the account settings", async () => {
    mockGetMyLegalPageAgreements.mockResolvedValueOnce({
      privacyPage: privacy,
      termsPage: terms,
    });
    const { readLegalPageAgreementExemptPaths } = await importModule();

    await expect(
      readLegalPageAgreementExemptPaths(tenantId, "en", "access-token")
    ).resolves.toEqual(["/terms", "/legal/privacy", "/settings"]);
  });

  it("asks nothing of a reader who owes nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockGetMyLegalPageAgreements.mockResolvedValueOnce({});
    const { readLegalPageAgreementExemptPaths } = await importModule();

    await expect(
      readLegalPageAgreementExemptPaths(tenantId, "en", "access-token")
    ).resolves.toBeNull();
    // A failed read answers null as well, and only the warning tells the two apart.
    expect(warn).not.toHaveBeenCalled();
  });

  it("asks nothing and logs the failure when the read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    const failure = new ConnectError("database is down", Code.Internal);
    mockGetMyLegalPageAgreements.mockRejectedValueOnce(failure);
    const { readLegalPageAgreementExemptPaths } = await importModule();

    await expect(
      readLegalPageAgreementExemptPaths(tenantId, "en", "access-token")
    ).resolves.toBeNull();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("getMyLegalPageAgreements"),
      failure
    );
  });

  it("leaves a session the API turned away to the page, unlogged", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockGetMyLegalPageAgreements.mockRejectedValueOnce(
      new ConnectError("session revoked", Code.Unauthenticated)
    );
    const { readLegalPageAgreementExemptPaths } = await importModule();

    await expect(
      readLegalPageAgreementExemptPaths(tenantId, "en", "access-token")
    ).resolves.toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("agreeToLegalPages", () => {
  it("is agreed once the reader owes nothing", async () => {
    mockAgreeToLegalPages.mockResolvedValueOnce({});
    const { agreeToLegalPages } = await importModule();

    await expect(
      agreeToLegalPages(tenantId, "en", ["v-terms"], "access-token")
    ).resolves.toBe("agreed");
    expect(mockAgreeToLegalPages).toHaveBeenCalledWith(
      { agreedPageVersionIds: ["v-terms"], locale: "en", tenant: { tenantId } },
      { headers: { authorization: "Bearer access-token" } }
    );
  });

  it("has changed when a version was published since the screen was drawn", async () => {
    mockAgreeToLegalPages.mockResolvedValueOnce({
      termsPage: { ...terms, versionId: "v-terms-2" },
    });
    const { agreeToLegalPages } = await importModule();

    await expect(
      agreeToLegalPages(tenantId, "en", ["v-terms"], "access-token")
    ).resolves.toBe("changed");
  });

  it("has changed when the tenant no longer names the page agreed to", async () => {
    mockAgreeToLegalPages.mockRejectedValueOnce(
      new ConnectError("not a legal page", Code.InvalidArgument)
    );
    const { agreeToLegalPages } = await importModule();

    await expect(
      agreeToLegalPages(tenantId, "en", ["v-old"], "access-token")
    ).resolves.toBe("changed");
  });

  it("propagates every other refusal", async () => {
    mockAgreeToLegalPages.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );
    const { agreeToLegalPages } = await importModule();

    await expect(
      agreeToLegalPages(tenantId, "en", ["v-terms"], "access-token")
    ).rejects.toMatchObject({ code: Code.Unauthenticated });
  });
});
