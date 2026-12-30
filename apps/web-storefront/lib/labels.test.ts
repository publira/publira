import { Code, ConnectError } from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getPublishedLabelDetail } from "./labels";

const { mockCacheTag, mockGetPublishedLabelDetail } = vi.hoisted(() => ({
  mockCacheTag: vi.fn(),
  mockGetPublishedLabelDetail: vi.fn(),
}));

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: mockCacheTag }));

vi.mock("./api-client", () => ({
  apiClient: {
    catalog: {
      getPublishedLabelDetail: mockGetPublishedLabelDetail,
    },
  },
}));

describe("getPublishedLabelDetail", () => {
  beforeEach(() => {
    mockGetPublishedLabelDetail.mockReset();
  });

  it("maps the label and one page of its series", async () => {
    mockGetPublishedLabelDetail.mockResolvedValueOnce({
      label: {
        name: "Label A",
        publicId: "LABEL_A",
        publishedSeriesCount: 3,
      },
      nextToken: "NEXT_SERIES",
      previousToken: "",
      series: [
        {
          creators: [{ name: "Creator A", publicId: "CREATOR_A" }],
          eyeCatchImageVariants: [
            {
              contentType: "image/webp",
              fileSizeBytes: 1024n,
              height: 1600,
              label: "portrait_1200w",
              url: "/images/series/series-1/portrait/1200",
              variantType: "portrait",
              width: 1200,
            },
          ],
          publicId: "SERIES_1",
          title: "Series 1",
        },
        { publicId: "SERIES_2", title: "Series 2" },
      ],
    });

    const result = await getPublishedLabelDetail(" TENANT_1 ", " LABEL_A ", {
      limit: 12,
      locale: "en",
      token: "",
    });

    expect(mockGetPublishedLabelDetail).toHaveBeenCalledWith({
      limit: 12,
      locale: "en",
      publicId: "LABEL_A",
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_1" },
      token: "",
    });
    expect(mockCacheTag.mock.calls).toEqual([
      ["tenant:TENANT_1:labels"],
      ["tenant:TENANT_1:series:list"],
    ]);
    expect(result).toEqual({
      ok: true,
      value: {
        id: "LABEL_A",
        name: "Label A",
        nextToken: "NEXT_SERIES",
        previousToken: "",
        // The shelf on the label page draws covers and creators, so the mapper
        // hands back the whole series item rather than a name and an id.
        series: [
          {
            credits: [
              { name: "Creator A", publicId: "CREATOR_A", roleName: "" },
            ],
            eyeCatchImageVariants: [
              {
                contentType: "image/webp",
                fileSizeBytes: 1024n,
                height: 1600,
                label: "portrait_1200w",
                url: "/images/series/series-1/portrait/1200",
                variantType: "portrait",
                width: 1200,
              },
            ],
            freeEpisodeCount: 0,
            labelName: "",
            labelPublicId: "",
            publicId: "SERIES_1",
            title: "Series 1",
          },
          {
            credits: [],
            freeEpisodeCount: 0,
            labelName: "",
            labelPublicId: "",
            publicId: "SERIES_2",
            title: "Series 2",
          },
        ],
        seriesCount: 3,
      },
    });
  });

  it("drops a series that has no public ID", async () => {
    mockGetPublishedLabelDetail.mockResolvedValueOnce({
      label: {
        name: "Label A",
        publicId: "LABEL_A",
        publishedSeriesCount: 1,
      },
      nextToken: "",
      previousToken: "",
      series: [
        { publicId: "  ", title: "Missing entry" },
        { publicId: "SERIES_1", title: " Series 1 " },
      ],
    });

    const result = await getPublishedLabelDetail("TENANT_1", "LABEL_A", {
      locale: "en",
    });

    expect(
      result.ok && result.value?.series.map((series) => series.publicId)
    ).toEqual(["SERIES_1"]);
  });

  it("answers a label that has no public ID as null", async () => {
    mockGetPublishedLabelDetail.mockResolvedValueOnce({
      label: {
        name: "Label A",
        publicId: "  ",
        publishedSeriesCount: 1,
      },
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await expect(
      getPublishedLabelDetail("TENANT_1", "LABEL_A", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers null when the response carries no label", async () => {
    mockGetPublishedLabelDetail.mockResolvedValueOnce({
      label: undefined,
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await expect(
      getPublishedLabelDetail("TENANT_1", "LABEL_A", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers null for a label the API does not find", async () => {
    mockGetPublishedLabelDetail.mockRejectedValueOnce(
      new ConnectError("label not found", Code.NotFound)
    );

    await expect(
      getPublishedLabelDetail("TENANT_1", "UNKNOWN_LABEL", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers null for a label the API refuses to serve", async () => {
    mockGetPublishedLabelDetail.mockRejectedValueOnce(
      new ConnectError("label not found", Code.PermissionDenied)
    );

    await expect(
      getPublishedLabelDetail("TENANT_1", "LABEL_A", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers a failed read as a value instead of throwing", async () => {
    mockGetPublishedLabelDetail.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      getPublishedLabelDetail("TENANT_1", "LABEL_A", { locale: "en" })
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});
