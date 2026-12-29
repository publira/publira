import { bindMessages } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import { strFromU8, strToU8, zipSync } from "fflate";
import type { Zippable } from "fflate";
import { describe, expect, it } from "vitest";

import {
  checkSeriesImport,
  readSeriesImportPages,
  SERIES_IMPORT_MANIFEST_NAME,
  SERIES_IMPORT_MAX_EPISODE_PAGES,
  SERIES_IMPORT_MAX_EPISODES,
  seriesImportPageContentType,
  seriesImportProblemText,
} from "./series-import-manifest";
import type { SeriesImportProblem } from "./series-import-manifest";

const NOW = Temporal.Instant.from("2026-11-06T00:00:00Z");

const page = strToU8("page");

/** A manifest as a test writes it, right or wrong. */
interface Manifest {
  episodes?: object[];
  series?: object;
  version?: number;
  volumes?: object[];
}

const manifest = (overrides: Manifest = {}) => ({
  episodes: [
    { pages: ["ep01/002.png", "ep01/001.png"], title: "Episode 1" },
    { pages: ["ep02/001.jpg"], price: 500, title: "Episode 2" },
  ],
  series: { title: "A series" },
  version: 1,
  ...overrides,
});

const PAGES = {
  "ep01/001.png": page,
  "ep01/002.png": page,
  "ep02/001.jpg": page,
};

const zipOf = (json: Manifest, files: Zippable = PAGES) =>
  zipSync({
    ...files,
    [SERIES_IMPORT_MANIFEST_NAME]: strToU8(JSON.stringify(json)),
  });

/** `count` one-page episodes, each with a page of its own. */
const episodesOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    pages: [`e${index}.png`],
    title: `Episode ${index + 1}`,
  }));

/** The ZIP entries the episodes list. */
const pagesOf = (episodes: { pages: string[] }[]) =>
  Object.fromEntries(
    episodes.flatMap(({ pages }) => pages.map((path) => [path, page]))
  );

const check = (zip: Uint8Array, seriesPublicId?: string) =>
  checkSeriesImport(zip, { currency: "JPY", now: NOW, seriesPublicId });

const problemsOf = (zip: Uint8Array, seriesPublicId?: string) => {
  const result = check(zip, seriesPublicId);

  return result.ok ? [] : result.problems;
};

const END_OF_CENTRAL_DIRECTORY_BYTES = 22;
const CENTRAL_HEADER_BYTES = 46;

/**
 * Each entry of a ZIP's central directory, to edit in place. It is the only
 * place `fflate` reads an entry's name, method, and sizes from, so an edit here
 * makes the ZIP a test needs and `zipSync` will not write.
 */
const centralHeaders = (zip: Uint8Array) => {
  const end = new DataView(
    zip.buffer,
    zip.byteOffset + zip.length - END_OF_CENTRAL_DIRECTORY_BYTES
  );

  let offset = end.getUint32(16, true);

  return Array.from({ length: end.getUint16(10, true) }, () => {
    const header = new DataView(zip.buffer, zip.byteOffset + offset);
    const nameLength = header.getUint16(28, true);

    const name = zip.subarray(
      offset + CENTRAL_HEADER_BYTES,
      offset + CENTRAL_HEADER_BYTES + nameLength
    );

    offset +=
      CENTRAL_HEADER_BYTES +
      nameLength +
      header.getUint16(30, true) +
      header.getUint16(32, true);

    return { header, name };
  });
};

/** A ZIP whose central directory header for this name is edited by `edit`. */
const editing = (
  zip: Uint8Array,
  path: string,
  edit: (header: DataView) => void
) => {
  for (const { header, name } of centralHeaders(zip)) {
    if (strFromU8(name) === path) {
      edit(header);
    }
  }

  return zip;
};

/** A ZIP whose entry of this name says it holds `size` bytes. */
const stating = (zip: Uint8Array, path: string, size: number) =>
  editing(zip, path, (header) => header.setUint32(24, size, true));

/** A ZIP whose entry of this name says it is compressed with `method`. */
const compressedWith = (zip: Uint8Array, path: string, method: number) =>
  editing(zip, path, (header) => header.setUint16(10, method, true));

/**
 * A ZIP holding the manifest twice, in a method nothing can read, so that
 * inflating either one fails the check as `manifest_invalid`.
 */
const zipWithManifestTwice = () => {
  const twin = `${SERIES_IMPORT_MANIFEST_NAME.slice(0, -1)}2`;
  const zip = zipOf(manifest(), { ...PAGES, [twin]: page });

  for (const { header, name } of centralHeaders(zip)) {
    if (strFromU8(name) === twin) {
      name.set(strToU8(SERIES_IMPORT_MANIFEST_NAME));
    }

    if (strFromU8(name) === SERIES_IMPORT_MANIFEST_NAME) {
      header.setUint16(10, 99, true);
    }
  }

  return zip;
};

/**
 * The zip64 record, its locator, and the end record `fflate` reads the entry
 * count from, with no entry behind them: a ZIP of 98 bytes stating `count`
 * entries, all of them past its end.
 */
const zipStatingEntries = (count: number) => {
  const zip = new Uint8Array(98);
  const view = new DataView(zip.buffer);

  view.setUint32(0, 0x06_06_4b_50, true);
  view.setUint32(32, count, true);
  view.setUint32(48, zip.length, true);
  view.setUint32(56, 0x07_06_4b_50, true);
  view.setUint32(76, 0x06_05_4b_50, true);
  view.setUint16(84, 0xff_ff, true);

  return zip;
};

/** Too many to walk within a test's timeout, were they all visited. */
const ENTRIES_NO_TEST_CAN_WALK = 100_000_000;

/** The fields of one episode a test overrides, right or wrong. */
interface EpisodeOverrides {
  pages?: string[];
  price?: number;
  rental?: number;
  scheduled_at?: string;
  title?: string;
}

const withEpisode = (episode: EpisodeOverrides) =>
  manifest({ episodes: [{ pages: ["ep01/001.png"], title: "E", ...episode }] });

describe("checkSeriesImport", () => {
  it("plans a new series with its episodes in manifest order and pages in listed order", () => {
    const result = check(
      zipOf(
        manifest({
          series: {
            locale: "ja",
            reading_direction: "ltr",
            synopsis: "About it",
            title: "A series",
          },
        })
      )
    );

    expect(result).toEqual({
      ok: true,
      plan: {
        episodes: [
          {
            pages: [
              { bytes: 4, path: "ep01/002.png" },
              { bytes: 4, path: "ep01/001.png" },
            ],
            price: 0,
            scheduledAt: "",
            title: "Episode 1",
          },
          {
            pages: [{ bytes: 4, path: "ep02/001.jpg" }],
            price: 500,
            scheduledAt: "",
            title: "Episode 2",
          },
        ],
        target: {
          kind: "new",
          locale: "ja",
          readingDirection: "ltr",
          synopsis: "About it",
          title: "A series",
        },
      },
    });
  });

  it("targets an existing series by its id", () => {
    const result = check(zipOf(manifest({ series: { id: "SERIES001" } })));

    expect(result.ok && result.plan.target).toEqual({
      kind: "existing",
      publicId: "SERIES001",
    });
  });

  it("reads a price in the currency's own units", () => {
    const result = checkSeriesImport(zipOf(withEpisode({ price: 4.99 })), {
      currency: "USD",
      now: NOW,
    });

    expect(result.ok && result.plan.episodes[0]?.price).toBe(499);
  });

  it("reads a future scheduled_at into an instant", () => {
    const result = check(
      zipOf(withEpisode({ scheduled_at: "2030-01-01T00:00:00+09:00" }))
    );

    expect(result.ok && result.plan.episodes[0]?.scheduledAt).toBe(
      "2029-12-31T15:00:00Z"
    );
  });

  it.each<[string, Uint8Array, SeriesImportProblem[]]>([
    ["a file that is no ZIP", strToU8("no zip"), [{ code: "zip_invalid" }]],
    [
      "a ZIP without a manifest",
      zipSync({ "a.png": page }),
      [{ code: "manifest_missing" }],
    ],
    [
      "a manifest that is not JSON",
      zipSync({ [SERIES_IMPORT_MANIFEST_NAME]: strToU8("{") }),
      [{ code: "manifest_invalid" }],
    ],
    [
      "a version it does not read",
      zipOf(manifest({ version: 2 })),
      [{ code: "version_unsupported" }],
    ],
    [
      "a manifest without a series",
      zipOf({ episodes: manifest().episodes, version: 1 }),
      [{ code: "series_required" }],
    ],
    [
      "a manifest without episodes",
      zipOf({ series: manifest().series, version: 1 }),
      [{ code: "episodes_required" }],
    ],
    [
      "a manifest listing no episodes",
      zipOf(manifest({ episodes: [] })),
      [{ code: "episodes_required" }],
    ],
    [
      "an unknown key at the top",
      zipOf(manifest({ volumes: [] })),
      [{ code: "unknown_key", key: "volumes" }],
    ],
    [
      "an unknown key on the series",
      zipOf(manifest({ series: { genre: "x", title: "A" } })),
      [{ code: "series_unknown_key", key: "genre" }],
    ],
    [
      "a new series without a title",
      zipOf(manifest({ series: { synopsis: "x" } })),
      [{ code: "series_field_invalid", field: "title" }],
    ],
    [
      "an unknown key on an episode",
      zipOf(withEpisode({ rental: 1 })),
      [{ code: "episode_unknown_key", episode: "#1", key: "rental" }],
    ],
    [
      "an episode with no title",
      zipOf(withEpisode({ title: "" })),
      [{ code: "episode_field_invalid", episode: "#1", field: "title" }],
    ],
    [
      "a negative price",
      zipOf(withEpisode({ price: -1 })),
      [{ code: "episode_field_invalid", episode: "#1", field: "price" }],
    ],
    [
      "a price with more decimals than the currency has",
      zipOf(withEpisode({ price: 1.5 })),
      [{ code: "episode_field_invalid", episode: "E", field: "price" }],
    ],
    [
      "a price past what an int32 holds",
      zipOf(withEpisode({ price: 2_147_483_648 })),
      [{ code: "episode_field_invalid", episode: "E", field: "price" }],
    ],
    [
      "a scheduled_at without an offset",
      zipOf(withEpisode({ scheduled_at: "2030-01-01T00:00:00" })),
      [{ code: "episode_field_invalid", episode: "E", field: "scheduled_at" }],
    ],
    [
      "a scheduled_at that has passed",
      zipOf(withEpisode({ scheduled_at: "2026-11-01T00:00:00+09:00" })),
      [{ code: "scheduled_at_passed", episode: "E" }],
    ],
    [
      "an episode with no pages",
      zipOf(withEpisode({ pages: [] })),
      [{ code: "pages_required", episode: "E" }],
    ],
    [
      "a page not in the ZIP",
      zipOf(withEpisode({ pages: ["ep01/001.png", "nope.png"] })),
      [{ code: "page_missing", episode: "E", path: "nope.png" }],
    ],
    [
      "a path listed twice",
      zipOf(withEpisode({ pages: ["ep01/001.png", "ep01/001.png"] })),
      [{ code: "page_duplicated", episode: "E", path: "ep01/001.png" }],
    ],
    [
      "a page that is not an image",
      zipOf(withEpisode({ pages: ["notes.txt"] }), { "notes.txt": page }),
      [{ code: "page_not_image", episode: "E", path: "notes.txt" }],
    ],
    [
      "an empty page",
      zipOf(withEpisode({ pages: ["a.png"] }), { "a.png": new Uint8Array() }),
      [{ code: "page_unreadable", episode: "E", path: "a.png" }],
    ],
    [
      "a page in a method it cannot inflate",
      compressedWith(
        zipOf(withEpisode({ pages: ["a.png"] }), { "a.png": page }),
        "a.png",
        99
      ),
      [{ code: "page_unreadable", episode: "E", path: "a.png" }],
    ],
    [
      "a page over 20MB",
      zipOf(withEpisode({ pages: ["a.png"] }), {
        "a.png": new Uint8Array(20 * 1024 * 1024 + 1),
      }),
      [{ code: "page_too_large", episode: "E", path: "a.png" }],
    ],
  ])("refuses %s", (_name, zip, problems) => {
    expect(problemsOf(zip)).toEqual(problems);
  });

  it("refuses a ZIP stating more entries than its length can hold without visiting them", () => {
    expect(problemsOf(zipStatingEntries(ENTRIES_NO_TEST_CAN_WALK))).toEqual([
      { code: "zip_invalid" },
    ]);
  });

  it("reads a ZIP holding many entries of nothing", () => {
    const empty = new Uint8Array(0);

    const files = Object.fromEntries(
      Array.from({ length: 10_000 }, (_, index) => [`other/${index}`, empty])
    );

    expect(check(zipOf(manifest(), { ...PAGES, ...files })).ok).toBe(true);
  });

  it("refuses a ZIP holding the manifest twice with neither inflated", () => {
    expect(problemsOf(zipWithManifestTwice())).toEqual([
      { code: "manifest_duplicated" },
    ]);
  });

  it("refuses a stored manifest past its limit that states less", () => {
    const json = `${JSON.stringify(manifest())}${" ".repeat(1024 * 1024)}`;

    expect(
      problemsOf(
        stating(
          zipSync({
            ...PAGES,
            [SERIES_IMPORT_MANIFEST_NAME]: [strToU8(json), { level: 0 }],
          }),
          SERIES_IMPORT_MANIFEST_NAME,
          13
        )
      )
    ).toEqual([{ code: "manifest_too_large" }]);
  });

  it("refuses a stored page past its limit that states less", () => {
    const pages = ["a.png"];

    expect(
      problemsOf(
        stating(
          zipOf(withEpisode({ pages }), {
            "a.png": [new Uint8Array(20 * 1024 * 1024 + 1), { level: 0 }],
          }),
          "a.png",
          1
        )
      )
    ).toEqual([{ code: "page_too_large", episode: "E", path: "a.png" }]);
  });

  // The check holds a deflated entry to the size it states, so one stating
  // less than it inflates to has to come out cut to that size: inflated whole,
  // a ZIP of a few kilobytes would put megabytes past either limit in memory.
  it("cuts a deflated manifest past its limit that states less to that size", () => {
    const json = `${JSON.stringify(manifest())}${" ".repeat(1024 * 1024)}`;

    // Inflated whole, this manifest is valid JSON and the check passes.
    expect(
      problemsOf(
        stating(
          zipSync({
            ...PAGES,
            [SERIES_IMPORT_MANIFEST_NAME]: strToU8(json),
          }),
          SERIES_IMPORT_MANIFEST_NAME,
          13
        )
      )
    ).toEqual([{ code: "manifest_invalid" }]);
  });

  it("reads no more of a deflated page past its limit than it states", () => {
    const zip = stating(
      zipOf(withEpisode({ pages: ["a.png"] }), {
        "a.png": new Uint8Array(20 * 1024 * 1024 + 1),
      }),
      "a.png",
      1
    );

    const result = check(zip);
    const pages = result.ok ? (result.plan.episodes[0]?.pages ?? []) : [];

    expect(pages).toEqual([{ bytes: 1, path: "a.png" }]);
    expect(readSeriesImportPages(zip, pages)["a.png"]).toHaveLength(1);
  });

  it.each([
    ["less", 1],
    ["more", 1024],
  ])(
    "counts a stored page stating %s than it holds at what reading it yields",
    (_name, stated) => {
      const zip = stating(
        zipOf(withEpisode({ pages: ["a.png"] }), {
          "a.png": [strToU8("stored page"), { level: 0 }],
        }),
        "a.png",
        stated
      );

      const result = check(zip);
      const pages = result.ok ? (result.plan.episodes[0]?.pages ?? []) : [];

      expect(pages).toEqual([{ bytes: 11, path: "a.png" }]);
      expect(readSeriesImportPages(zip, pages)["a.png"]).toHaveLength(11);
    }
  );

  it("refuses a path listed by two episodes, naming the second", () => {
    expect(
      problemsOf(
        zipOf(
          manifest({
            episodes: [
              { pages: ["ep01/001.png"], title: "One" },
              { pages: ["ep01/001.png"], title: "Two" },
            ],
          })
        )
      )
    ).toEqual([
      { code: "page_duplicated", episode: "Two", path: "ep01/001.png" },
    ]);
  });

  it("refuses more pages than an episode takes", () => {
    const pages = Array.from(
      { length: SERIES_IMPORT_MAX_EPISODE_PAGES + 1 },
      (_, index) => `p${index}.png`
    );

    expect(
      problemsOf(
        zipOf(
          withEpisode({ pages }),
          Object.fromEntries(pages.map((path) => [path, page]))
        )
      )
    ).toEqual([{ code: "pages_too_many", episode: "E" }]);
  });

  describe("on the number of episodes", () => {
    it("takes as many episodes as a manifest may list", () => {
      const episodes = episodesOf(SERIES_IMPORT_MAX_EPISODES);
      const result = check(zipOf(manifest({ episodes }), pagesOf(episodes)));

      expect(result.ok && result.plan.episodes).toHaveLength(
        SERIES_IMPORT_MAX_EPISODES
      );
    });

    it("refuses one more with that problem alone, though its episodes are wrong too", () => {
      const episodes = [
        ...episodesOf(SERIES_IMPORT_MAX_EPISODES),
        { pages: ["gone.png"], title: "Last" },
      ];

      expect(
        problemsOf(
          zipOf(manifest({ episodes }), pagesOf(episodes.slice(0, -1)))
        )
      ).toEqual([{ code: "episodes_too_many" }]);
    });

    it("refuses it alongside a problem with the series", () => {
      const episodes = episodesOf(SERIES_IMPORT_MAX_EPISODES + 1);

      expect(
        problemsOf(zipOf(manifest({ episodes, series: {} }), pagesOf(episodes)))
      ).toEqual([
        { code: "series_field_invalid", field: "title" },
        { code: "episodes_too_many" },
      ]);
    });
  });

  it("reports every problem it finds rather than the first", () => {
    expect(
      problemsOf(
        zipOf(
          manifest({
            episodes: [
              { pages: ["gone-1.png"], title: "One" },
              { pages: ["gone-2.png"], title: "Two" },
            ],
          })
        )
      )
    ).toEqual([
      { code: "page_missing", episode: "One", path: "gone-1.png" },
      { code: "page_missing", episode: "Two", path: "gone-2.png" },
    ]);
  });

  describe("on a series' episode list", () => {
    it("takes the manifest naming that series", () => {
      expect(
        check(zipOf(manifest({ series: { id: "SERIES001" } })), "SERIES001").ok
      ).toBe(true);
    });

    it("refuses another series and a new one", () => {
      const problem = [{ code: "series_mismatch" }];

      expect(
        problemsOf(zipOf(manifest({ series: { id: "OTHER" } })), "SERIES001")
      ).toEqual(problem);
      expect(problemsOf(zipOf(manifest()), "SERIES001")).toEqual(problem);
    });
  });
});

it("takes a page in every format an episode may have", () => {
  const pages = ["a.jpg", "b.gif", "c.webp", "d.heic", "e.heif", "f.avif"];

  const zip = zipOf(
    manifest({
      episodes: [{ pages: [...pages, "g.jxl"], title: "Episode 1" }],
    }),
    Object.fromEntries([...pages, "g.jxl"].map((name) => [name, page]))
  );

  expect(problemsOf(zip)).toEqual([]);
  expect(seriesImportPageContentType("e.heif")).toBe("image/heic");
  expect(seriesImportPageContentType("g.jxl")).toBe("image/jxl");
});

describe("readSeriesImportPages", () => {
  it("inflates only the pages asked for", () => {
    const zip = zipSync({
      "a.png": strToU8("page a"),
      "b.png": strToU8("page b"),
    });

    expect(
      Object.keys(readSeriesImportPages(zip, [{ bytes: 6, path: "b.png" }]))
    ).toEqual(["b.png"]);
  });
});

describe("seriesImportProblemText", () => {
  const t = bindMessages(sharedCatalog("en"), "en");

  it("states the limit each count problem is over", () => {
    const problems: SeriesImportProblem[] = [
      { code: "episodes_too_many" },
      { code: "pages_too_many", episode: "E" },
    ];

    expect(
      problems.map((problem) => seriesImportProblemText(t, problem))
    ).toEqual([
      "The manifest lists more than 200 episodes. Split the episodes over several ZIPs that name the same series by its ID.",
      "E: more than 1,000 pages are listed.",
    ]);
  });
});
