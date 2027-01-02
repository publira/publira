/**
 * Records created by `db/seeds/scenarios/970_shuffled_pages.sql`.
 *
 * Whether episode pages are delivered as shuffled tiles is one setting for a
 * whole tenant, so the suites that read shuffled pages do so on a tenant of
 * their own.
 */

export const SHUFFLED_PAGES_SCENARIO = "970_shuffled_pages";

export const SHUFFLED_PAGES_TENANT_ID = "018f1ae0-0001-7000-8000-000000000001";

/** Password hash is the same as `adminpass`. */
export const SHUFFLED_PAGES_ADMIN = {
  email: "shuffled-admin@example.com",
  password: "adminpass",
} as const;

/** The reader who bought the priced episode. Password hash is `memberpass`. */
export const SHUFFLED_PAGES_MEMBER = {
  email: "shuffled-member@example.com",
  password: "memberpass",
  publicId: "ShufMMBRAAA1",
} as const;

const SERIES_PATH = "/series/ShufSERSAAA1/episodes";

/** Each of the two has three pages. */
export const SHUFFLED_PAGES_EPISODES = {
  free: {
    path: `${SERIES_PATH}/ShufEPSDAAA1`,
    publicId: "ShufEPSDAAA1",
    title: "Shuffled Episode 001-01",
  },
  paid: {
    path: `${SERIES_PATH}/ShufEPSDAAA2`,
    publicId: "ShufEPSDAAA2",
    title: "Shuffled Episode 001-02",
  },
} as const;
