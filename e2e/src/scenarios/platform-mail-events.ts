/**
 * Records created by `db/seeds/scenarios/920_platform_mail_events.sql`, and the
 * credentials `platform.mail-event-settings.spec.ts` saves. Re-applying the
 * file deletes the tenants and writes them again, with the mails sent in them
 * and what a report recorded.
 */

export const PLATFORM_MAIL_EVENTS_SCENARIO = "920_platform_mail_events";

/** The tenant whose reader's mail is reported as bounced. */
export const MAIL_EVENTS_BOUNCED_TENANT = "MevtTNNTAAA1";

/** The tenant whose reader has the same address, and goes on being mailed. */
export const MAIL_EVENTS_DELIVERED_TENANT = "MevtTNNTAAA2";

/** The address of the one reader of each of the two tenants. */
export const MAIL_EVENTS_READER_EMAIL = "mail-events-reader@example.com";

/** Password hash is the same as `platformpass`. */
export const MAIL_EVENTS_OPERATOR = {
  email: "mail-events-operator@example.com",
  password: "platformpass",
} as const;

/** Password hash is the same as `platformpass`. */
export const MAIL_EVENTS_AUDITOR = {
  email: "mail-events-auditor@example.com",
  password: "platformpass",
} as const;

export const MAILGUN_SIGNING_KEY = "key-mail-events-e2e-signing";

export const SES_WEBHOOK_TOKEN = "mail-events-e2e-token-of-40-characters-x";
