// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EpisodeCredits } from "./episode-credits";

const { mockGetPublishedCreatorDetail } = vi.hoisted(() => ({
  mockGetPublishedCreatorDetail: vi.fn(),
}));

vi.mock("#lib/creators", () => ({
  getPublishedCreatorDetail: mockGetPublishedCreatorDetail,
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const REGULAR = { name: "Jane Doe", publicId: "CREATOR01", roleName: "Story" };
const GUEST = { name: "John Roe", publicId: "CREATOR02", roleName: "Art" };

const renderCredits = async () =>
  render(
    await EpisodeCredits({
      credits: [REGULAR, GUEST],
      locale: "en",
      tenantId: "TENANT_1",
      workCredits: [REGULAR],
    })
  );

const linkNames = () =>
  screen.getAllByRole("link").map((link) => link.textContent);

describe("EpisodeCredits", () => {
  beforeEach(() => {
    mockGetPublishedCreatorDetail.mockReset();
  });

  afterEach(cleanup);

  it("links a guest who has a page of their own, and looks up no one the work credits", async () => {
    mockGetPublishedCreatorDetail.mockResolvedValue({
      ok: true,
      value: { id: GUEST.publicId, name: GUEST.name },
    });

    await renderCredits();

    expect(linkNames()).toEqual([REGULAR.name, GUEST.name]);
    expect(
      mockGetPublishedCreatorDetail.mock.calls.map(([, creatorId]) => creatorId)
    ).toEqual([GUEST.publicId]);
  });

  it.each([
    ["has no page", { ok: true, value: null }],
    ["could not be looked up", { error: "Unavailable", ok: false }],
  ])("names a guest who %s as text", async (_, result) => {
    mockGetPublishedCreatorDetail.mockResolvedValue(result);

    const { container } = await renderCredits();

    expect(linkNames()).toEqual([REGULAR.name]);
    expect(container.textContent).toBe("Story Jane Doe/Art John Roe");
  });
});
