/**
 * Records created by `db/seeds/scenarios/550_episode_rentals.sql`. Re-applying
 * it deletes the tenant and writes it again, which takes the payment settings
 * the suite stores and the sales its readers paid for with it.
 *
 * The series takes 10% off the rest of it bought in one checkout, and the
 * tenant takes tips.
 */

export const EPISODE_RENTALS_SCENARIO = "550_episode_rentals";

/** The tenant, whose internal ID names its storefront cache tags. */
export const EPISODE_RENTALS_TENANT = {
  id: "018f1100-0001-7000-8000-000000000001",
  publicId: "RentTNNTAAA1",
} as const;

/**
 * The code a neighbouring tenant, `Rentals Neighbour Tenant`, issued: 50% off
 * its whole catalog, and nothing a reader of this tenant can apply.
 */
export const EPISODE_RENTALS_NEIGHBOUR_CODE = "NEIGHBOUR50";

/** Tenant admin who takes the tenant's payments. Password hash is `adminpass`. */
export const EPISODE_RENTALS_ADMIN = {
  email: "rentals-admin@example.com",
  name: "Rentals E2E Admin",
  password: "adminpass",
  publicId: "RentADMNAAA1",
} as const;

export const EPISODE_RENTALS_SERIES = {
  publicId: "RentSERSAAA1",
  title: "Rental Series 001",
} as const;

/** The Author episode 1 credits, with half of each sale. */
export const EPISODE_RENTALS_CREATOR = {
  name: "Mina Ito",
  publicId: "RentCRTRAAA1",
} as const;

/** 300 yen to keep, or 100 yen for 48 hours. */
export const EPISODE_RENTALS_EPISODE = {
  publicId: "RentEPSDAAA1",
  title: "Rental Episode 001-01",
} as const;

/** The amounts the tenant takes tips in, on top of the one the tipper gave. */
export const EPISODE_RENTALS_TIP = {
  amounts: ["¥100", "¥300", "¥1,000"],
  /** What the tipper gave before the suite starts. */
  given: "¥300",
} as const;

/**
 * The later episodes, 200 yen each to keep and never rented. The last one
 * sells for 150 under {@link EPISODE_RENTALS_CAMPAIGN}.
 */
export const EPISODE_RENTALS_LATER_EPISODES = [
  { publicId: "RentEPSDAAA2", title: "Rental Episode 001-02" },
  { publicId: "RentEPSDAAA3", title: "Rental Episode 001-03" },
  { publicId: "RentEPSDAAA4", title: "Rental Episode 001-04" },
] as const;

/**
 * The campaign open on episode 4, which ends at a fixed instant: 3:00 PM on
 * Sunday 30 March 2036 in the tenant's UTC.
 */
export const EPISODE_RENTALS_CAMPAIGN = {
  endsAt: "2036-03-30T15:00:00Z",
  episode: EPISODE_RENTALS_LATER_EPISODES[2],
} as const;

/** Episodes 2 and 3 together for 350 yen. */
export const EPISODE_RENTALS_VOLUME = {
  publicId: "RentVLMEAAA1",
  title: "Rental Volume 1",
} as const;

/** The readers, who hold nothing yet. Password hash is `memberpass`. */
export const EPISODE_RENTALS_READERS = {
  /** Buys the permanent copy. */
  buyer: {
    email: "rental-buyer@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA2",
  },
  /** Buys episode 4 at its campaign price. */
  campaignBuyer: {
    email: "campaign-buyer@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA5",
  },
  /**
   * Starts buying episode 1 at its gate and leaves the checkout page with
   * **Cancel**, before anything is paid.
   */
  checkoutLeaver: {
    email: "checkout-leaver@example.com",
    password: "memberpass",
    publicId: "RentMMBRAABC",
  },
  /** Applies the admin's promotion code at episode 1's gate and buys it. */
  codeBuyer: {
    email: "code-buyer@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA6",
  },
  /**
   * Enters a promotion code nobody issued, then the one a neighbouring tenant
   * did, and is refused both.
   */
  codeMistyper: {
    email: "code-mistyper@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA7",
  },
  /**
   * Chooses Stripe at episode 2's gate once the tenant takes payments through
   * PAY.JP beside it, and is shown that choice there for the documentation.
   */
  providerChooser: {
    email: "provider-chooser@example.com",
    password: "memberpass",
    publicId: "RentMMBRAABA",
  },
  /**
   * Buys episode 3 once the tenant's Stripe endpoint is one of an API version
   * the install does not read, and is refused.
   */
  refusedBuyer: {
    email: "refused-buyer@example.com",
    password: "memberpass",
    publicId: "RentMMBRAABB",
  },
  /** Buys every episode in one checkout, at the series' discount. */
  remainderBuyer: {
    email: "remainder-buyer@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA4",
  },
  /** Rents the episode for its 48 hours. */
  renter: {
    email: "rental-renter@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA1",
  },
  /** Holds episode 1 and gave a tip of 300 yen on it, and tips again. */
  tipper: {
    email: "rental-tipper@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA9",
  },
  /** Buys the volume from the series page. */
  volumeBuyer: {
    email: "volume-buyer@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA3",
  },
  /** Applies the admin's promotion code to the volumes and buys one. */
  volumeCodeBuyer: {
    email: "volume-code-buyer@example.com",
    password: "memberpass",
    publicId: "RentMMBRAAA8",
  },
} as const;

export const episodeRentalsSeriesPath = `/series/${EPISODE_RENTALS_SERIES.publicId}`;

export const episodeRentalPath = `${episodeRentalsSeriesPath}/episodes/${EPISODE_RENTALS_EPISODE.publicId}`;
