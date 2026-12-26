import type { BulkEpisodeCreditOperation } from "#lib/episode";

/** What the bulk credit edit does to the credits of the chosen episodes. */
export const CREDIT_OPERATIONS = [
  "add",
  "replace",
  "remove",
  "set_share",
] as const satisfies readonly BulkEpisodeCreditOperation["type"][];

export type CreditOperation = (typeof CREDIT_OPERATIONS)[number];
