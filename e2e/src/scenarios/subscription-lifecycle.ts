/**
 * Records created by `db/seeds/scenarios/870_subscription_lifecycle.sql`.
 * Re-applying it deletes the tenant and writes it again, which takes the
 * payment settings the suite stores and the readers' subscriptions with it.
 */

export const SUBSCRIPTION_LIFECYCLE_SCENARIO = "870_subscription_lifecycle";

/** The tenant's name, which heads the mail its readers are sent. */
export const SUBSCRIPTION_LIFECYCLE_TENANT_NAME = "Lifecycle Tenant";

/** Tenant admin who takes the tenant's payments. Password hash is `adminpass`. */
export const SUBSCRIPTION_LIFECYCLE_ADMIN = {
  email: "lifecycle-admin@example.com",
  password: "adminpass",
} as const;

/**
 * The readers, who hold nothing yet, one for each outcome the suite drives a
 * subscription to. Password hash is `memberpass`.
 */
export const SUBSCRIPTION_LIFECYCLE_READERS = {
  /** Cancels in the customer portal, and the period then runs out. */
  canceled: {
    email: "lifecycle-canceled@example.com",
    password: "memberpass",
    publicId: "SbcyMMBRAAA3",
  },
  /** Whose renewals fail until Stripe gives up and cancels. */
  lapsed: {
    email: "lifecycle-lapsed@example.com",
    password: "memberpass",
    publicId: "SbcyMMBRAAA4",
  },
  /** Whose renewal fails once. */
  pastDue: {
    email: "lifecycle-past-due@example.com",
    password: "memberpass",
    publicId: "SbcyMMBRAAA2",
  },
  /** Whose renewal goes through. */
  renewed: {
    email: "lifecycle-renewed@example.com",
    password: "memberpass",
    publicId: "SbcyMMBRAAA1",
  },
} as const;

/** 300 yen, in the series under the label the plan opens. */
export const SUBSCRIPTION_LIFECYCLE_EPISODE = {
  publicId: "SbcyEPSDAAA1",
  seriesPublicId: "SbcySERSAAA1",
  title: "Dawn Episode 001-01",
} as const;

/** The plan of the label, 980 yen a month. */
export const SUBSCRIPTION_LIFECYCLE_PLAN = {
  name: "Dawn pass",
  publicId: "SbcyPLANAAA1",
} as const;
