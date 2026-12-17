import type { SearchParamValue } from "@publira/utils/search-params";
import {
  searchParamCursorToken,
  searchParamDate,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

interface ParseAuditLogFiltersInput {
  action?: SearchParamValue;
  actor_user_id?: SearchParamValue;
  actor_user_public_id?: SearchParamValue;
  created_from?: SearchParamValue;
  created_to?: SearchParamValue;
  tenant_id?: SearchParamValue;
  token?: SearchParamValue;
}

export interface AuditLogFilters {
  action: string;
  /** The operator by the primary key the actor filter writes. */
  actorUserId: string;
  /**
   * The operator's `public_id`: the twin the actor filter writes beside the
   * key, or, alone, the actor a link made before the filter names.
   */
  actorUserPublicId: string;
  /**
   * The first and last day of the period, inclusive, as calendar days of the
   * platform's default time zone (`YYYY-MM-DD`). Empty leaves that end open.
   */
  createdFrom: string;
  createdTo: string;
  /**
   * The tenant the list is narrowed to, by public ID: the ID a tenant's URL
   * already names, so a link from `/tenants/<public ID>` carries the same value.
   * The page resolves it to the internal ID `ListAuditLogs` filters on.
   */
  tenantPublicId: string;
  token: string;
}

/**
 * The shape of every action the server records: lower-case words joined by
 * underscores. The filter keeps an action of this shape that the console has
 * no option for, such as one a newer server records, so a link that names it
 * still narrows the log.
 */
const AUDIT_ACTION_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;

/**
 * Every filter falls back to the default list view: an unusable query string
 * still renders `/audit-logs` instead of 404ing an operator out of the log.
 * Cursor tokens stay opaque — they are not trimmed or length-capped here.
 */
const auditLogFiltersSchema = z.object({
  action: searchParamString({ fallback: "" }).transform((action) =>
    AUDIT_ACTION_RE.test(action) ? action : ""
  ),
  actor_user_id: searchParamString({ fallback: "" }).pipe(
    z.union([z.guid(), z.literal("")]).catch("")
  ),
  actor_user_public_id: searchParamString({ fallback: "" }),
  created_from: searchParamDate({ fallback: "" }),
  created_to: searchParamDate({ fallback: "" }),
  tenant_id: searchParamString({ fallback: "" }),
  token: searchParamCursorToken(),
});

export const parseAuditLogFilters = (
  input: ParseAuditLogFiltersInput
): AuditLogFilters => {
  const parsed = auditLogFiltersSchema.parse(input);

  return {
    action: parsed.action,
    actorUserId: parsed.actor_user_id,
    actorUserPublicId: parsed.actor_user_public_id,
    createdFrom: parsed.created_from,
    createdTo: parsed.created_to,
    tenantPublicId: parsed.tenant_id,
    token: parsed.token,
  };
};
