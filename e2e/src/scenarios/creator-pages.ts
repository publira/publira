/**
 * Records created by `db/seeds/scenarios/730_creator_pages.sql`, which applies
 * `320_creator_reader.sql` first.
 *
 * The creator reader is linked to `Seed Author 001` and `Seed Author 002`, the
 * development seed tenant shows them their pages and sales, November and
 * December 2025 are closed, and readers have commented on episodes of
 * `Seed Series 001` and `Seed Series 003`.
 */

import { SEED_MEMBER } from "./seed-users";

export const CREATOR_PAGES_SCENARIO = "730_creator_pages";

/** The Authors the creator reader is linked to, oldest link first. */
export const CREATOR_PAGES_CREATORS = [
  { id: "018f0e71-0001-7000-8000-000000000001", name: "Seed Author 001" },
  { id: "018f0e71-0002-7000-8000-000000000002", name: "Seed Author 002" },
] as const;

/**
 * `Seed Author 003`, whom December credits beside the creator reader's Authors
 * and whom the reader is not linked to.
 */
export const CREATOR_PAGES_UNLINKED_CREATOR = {
  id: "018f0e71-0003-7000-8000-000000000003",
  name: "Seed Author 003",
} as const;

/**
 * The series of the other Authors December credits: `Seed Author 002`, whose
 * lines are on their own page, and `Seed Author 003`, whom the creator reader
 * is not linked to.
 */
export const CREATOR_PAGES_OTHER_CREATORS_SERIES = [
  "Seed Series 002",
  "Seed Series 003",
] as const;

/**
 * December 2025 as `Seed Author 001` reads it: a line of the month's own sales
 * of `Seed Episode 001-10`, a line of the tips it received, and an adjustment
 * taking back a November sale of it that was refunded in full.
 */
export const CREATOR_PAGES_DECEMBER = {
  adjustment: "Refund adjustment for November 2025",
  csvRows: [
    "2025-12,Original Author,SeedSERSAAA1,Seed Series 001,SeedEPSDAA1A,Seed Episode 001-10,6,3000,0,50.00,1500,JPY,,sale",
    "2025-12,Original Author,SeedSERSAAA1,Seed Series 001,SeedEPSDAA1A,Seed Episode 001-10,2,300,0,50.00,150,JPY,,tip",
    "2025-12,Original Author,SeedSERSAAA1,Seed Series 001,SeedEPSDAA1A,Seed Episode 001-10,-1,-500,0,50.00,-250,JPY,2025-11,sale",
  ],
  fileName: "royalties-SeedAUTHAAA1-2025-12.csv",
  gross: "¥2,800",
  label: "December 2025",
  payout: "¥1,400",
  period: "2025-12",
  sales: "7",
  tip: "Tip",
} as const;

/**
 * The published comments on `Seed Author 001`'s episodes, newest first: the
 * creator reader's own, which the episode credits them on, and the development
 * seed member's.
 */
export const CREATOR_PAGES_COMMENTS = [
  {
    author: "Seed Author 001",
    body: "Thank you for reading to the end.",
    episodePath: "/series/SeedSERSAAA1/episodes/SeedEPSDAA1A",
    episodeTitle: "Seed Episode 001-10",
  },
  {
    author: SEED_MEMBER.name,
    body: "The first page already had me hooked.",
    episodePath: "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1",
    episodeTitle: "Seed Episode 001-01",
  },
] as const;

/** The comment on an episode of `Seed Series 003`, which no list of theirs shows. */
export const CREATOR_PAGES_OTHER_CREATORS_COMMENT =
  "A comment on another author's episode.";
