// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RestrictedAgeRating } from "#lib/age-rating";
import type { EpisodeAccessState } from "#lib/catalog";

import type { getReaderAgeRestriction } from "../_lib/reader-age-restriction";
import { EpisodeRatingGate } from "./episode-rating-gate";

const {
  mockGetMe,
  mockGetReaderAgeRestriction,
  mockReadAgeRatingConfirmation,
} = vi.hoisted(() => ({
  mockGetMe: vi.fn(),
  mockGetReaderAgeRestriction: vi.fn<typeof getReaderAgeRestriction>(),
  mockReadAgeRatingConfirmation: vi.fn(),
}));

vi.mock("../_lib/reader-age-restriction", () => ({
  getReaderAgeRestriction: mockGetReaderAgeRestriction,
}));

// `ageRatingLeftToConfirm` itself runs, over the reads it makes: the cookie,
// and the account `getReaderProvenAgeRating` takes the birth date from.
vi.mock("#lib/age-rating-confirmation-cookie", () => ({
  readAgeRatingConfirmation: mockReadAgeRatingConfirmation,
}));

vi.mock("#lib/auth", () => ({ getMe: mockGetMe }));

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/confirm-age-rating-action", () => ({
  confirmAgeRatingAction: vi.fn(),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

// `<Message>` resolves the locale through `next/root-params`, which only the
// Next.js compiler can provide. The catalog is the real one, so the assertions
// stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

const RULE_GATE = "This episode is age-restricted";
const RATING_GATE = "“Night Side” is rated R18";
const BODY = "Episode body";

const renderGate = async ({
  access,
  ageRating,
}: {
  access: EpisodeAccessState;
  ageRating?: RestrictedAgeRating;
}) =>
  render(
    await EpisodeRatingGate({
      access,
      checkoutSessionId: "cs_001",
      children: <p>{BODY}</p>,
      episodePublicId: "EPISODE_001",
      locale: "en",
      previewImages: [],
      readingDirection: "rtl",
      series: {
        ageRating,
        id: "ssssssss-ssss-4sss-8sss-ssssssssssss",
        locale: "en",
        publicId: "SERIES_001",
        title: "Night Side",
      },
      tenantId: "TENANT_001",
      timeZone: "UTC",
    })
  );

/** Which of the three things the gate can render is on screen. */
const shown = () =>
  [RULE_GATE, RATING_GATE, BODY].filter((text) => screen.queryByText(text));

beforeEach(() => {
  mockGetMe.mockReset().mockResolvedValue(null);
  mockGetReaderAgeRestriction.mockReset().mockResolvedValue(undefined);
  mockReadAgeRatingConfirmation
    .mockReset()
    .mockResolvedValue({ unknown: false });
});

afterEach(cleanup);

describe("EpisodeRatingGate", () => {
  it("Shows a reader the tenant's rule stops that gate alone, before asking them to confirm the rating", async () => {
    mockGetReaderAgeRestriction.mockResolvedValue({
      hasBirthDate: false,
      signedIn: true,
    });

    await renderGate({ access: "age_restricted", ageRating: "r18" });

    expect(shown()).toEqual([RULE_GATE]);
    expect(
      screen.getByRole("link", { name: "Add your date of birth" })
    ).toBeDefined();
    expect(mockGetReaderAgeRestriction).toHaveBeenCalledExactlyOnceWith({
      checkoutSessionId: "cs_001",
      episodePublicId: "EPISODE_001",
      locale: "en",
      seriesPublicId: "SERIES_001",
      tenantId: "TENANT_001",
    });
  });

  it("Falls to the rating confirmation when the rule does not stop the reader or their own read fails", async () => {
    await renderGate({ access: "age_restricted", ageRating: "r18" });

    expect(mockGetReaderAgeRestriction).toHaveBeenCalledOnce();
    expect(shown()).toEqual([RATING_GATE]);
    expect(
      screen.getByRole("button", { name: "I am 18 or older" })
    ).toBeDefined();
  });

  it.each<EpisodeAccessState>(["free", "entitled", "locked"])(
    "Asks for the rating without reading the reader's restriction when the access is %s",
    async (access) => {
      await renderGate({ access, ageRating: "r18" });

      expect(mockGetReaderAgeRestriction).not.toHaveBeenCalled();
      expect(shown()).toEqual([RATING_GATE]);
    }
  );

  it("Renders the page once the reader has confirmed the rating", async () => {
    mockReadAgeRatingConfirmation.mockResolvedValue({
      named: "r18",
      unknown: false,
    });

    await renderGate({ access: "age_restricted", ageRating: "r18" });

    expect(shown()).toEqual([BODY]);
  });

  it("Renders the page of an unrated series without reading the reader's session or cookie", async () => {
    await renderGate({ access: "free" });

    expect(shown()).toEqual([BODY]);
    expect(mockGetReaderAgeRestriction).not.toHaveBeenCalled();
    expect(mockGetMe).not.toHaveBeenCalled();
    expect(mockReadAgeRatingConfirmation).not.toHaveBeenCalled();
  });
});
