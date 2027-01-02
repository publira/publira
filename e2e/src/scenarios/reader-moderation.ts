/**
 * Records created by `db/seeds/scenarios/210_reader_moderation.sql`.
 *
 * The suite suspends one of these readers, deletes another, removes the third
 * one's icon, and removes the fourth one's multi-factor authentication, so it owns
 * accounts no other spec signs in as. Re-applying the scenario is what makes
 * the first active again, re-creates the second, gives the third its icon
 * back, and turns the fourth one's multi-factor authentication on again.
 */

export const READER_MODERATION_SCENARIO = "210_reader_moderation";

/**
 * The reader the suite suspends and then lets back in. The suite signs them in
 * to the site around both, to see the suspension keep them out.
 */
export const READER_MODERATION_SUSPEND = {
  email: "reader-moderation-suspend@example.com",
  name: "Reader Moderation E2E Suspend",
  password: "memberpass",
  publicId: "RmodMMBRAAA1",
} as const;

/** The reader the suite deletes, signing them in before and after it. */
export const READER_MODERATION_DELETE = {
  email: "reader-moderation-delete@example.com",
  name: "Reader Moderation E2E Delete",
  password: "memberpass",
  publicId: "RmodMMBRAAA2",
} as const;

/** The reader whose icon the suite removes. */
export const READER_MODERATION_ICON = {
  email: "reader-moderation-icon@example.com",
  name: "Reader Moderation E2E Icon",
  publicId: "RmodMMBRAAA3",
} as const;

/** The reader whose multi-factor authentication the suite removes. */
export const READER_MODERATION_MFA = {
  email: "reader-moderation-mfa@example.com",
  name: "Reader Moderation E2E Multi-factor",
  password: "memberpass",
  publicId: "RmodMMBRAAA4",
} as const;
