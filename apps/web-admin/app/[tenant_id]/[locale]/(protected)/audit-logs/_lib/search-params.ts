import type { SearchParamValue } from "@publira/utils/search-params";
import {
  searchParamCursorToken,
  searchParamDate,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

interface ParseAuditLogFiltersInput {
  action?: SearchParamValue;
  actor?: SearchParamValue;
  actor_public_id?: SearchParamValue;
  from?: SearchParamValue;
  token?: SearchParamValue;
  to?: SearchParamValue;
}

/**
 * The filters as the address carries them. The console writes the actor's
 * primary key into `actor`; a link made before it did carries a `public_id`,
 * which still names the actor.
 */
export interface AuditLogFilters {
  action: string;
  actor: string;
  /**
   * The actor's `public_id`, which the actor filter writes beside the key:
   * the member search the screen finds the actor it shows by matches it, and
   * it names an actor who is no longer a member.
   */
  actorPublicId: string;
  from: string;
  token: string;
  to: string;
}

/**
 * The shape of every action the server records: lower-case words joined by
 * underscores. The filter keeps an action of this shape that the console has
 * no option for, such as one a newer server records, so a link that names it
 * still narrows the log.
 */
const AUDIT_ACTION_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;

/**
 * Every filter falls back to `""`, the "no filter" value this screen already
 * uses: an unusable query string still renders the default view instead of
 * 404ing an operator out of the audit log.
 */
const auditLogFiltersSchema = z.object({
  action: searchParamString({ fallback: "" }).transform((action) =>
    AUDIT_ACTION_RE.test(action) ? action : ""
  ),
  actor: searchParamString({ fallback: "" }),
  actor_public_id: searchParamString({ fallback: "" }),
  from: searchParamDate({ fallback: "" }),
  to: searchParamDate({ fallback: "" }),
  token: searchParamCursorToken(),
});

export const parseAuditLogFilters = (
  input: ParseAuditLogFiltersInput
): AuditLogFilters => {
  const { actor_public_id: actorPublicId, ...filters } =
    auditLogFiltersSchema.parse(input);

  return { ...filters, actorPublicId };
};
