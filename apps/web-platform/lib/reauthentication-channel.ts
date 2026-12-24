import { z } from "zod";

/**
 * How the window an operator confirms themselves in tells the dialog that
 * opened it what came of it. The providers' own pages can sever the opener
 * relation, so the two talk over a channel every tab of this origin shares.
 */
export const REAUTHENTICATION_CHANNEL = "publira-reauthentication";

/** Where the callback sends that window, which reports the outcome and closes. */
export const REAUTHENTICATED_PATH = "/reauthenticated";

export const REAUTHENTICATION_OUTCOMES = [
  /** The operator stopped at the provider. */
  "cancelled",
  "confirmed",
  "failed",
  /** The sign-in was not to an account linked to the operator. */
  "unconfirmed",
] as const;

export type ReauthenticationOutcome =
  (typeof REAUTHENTICATION_OUTCOMES)[number];

/**
 * `attempt` names the dialog the outcome is for: another tab may have one of
 * its own open, on a change the operator has not agreed to send.
 */
export const reauthenticationReportSchema = z.object({
  attempt: z.string().min(1),
  outcome: z.enum(REAUTHENTICATION_OUTCOMES),
});

export type ReauthenticationReport = z.infer<
  typeof reauthenticationReportSchema
>;

export const reauthenticatedPath = (report: ReauthenticationReport): string =>
  `${REAUTHENTICATED_PATH}?${new URLSearchParams({ ...report }).toString()}`;
