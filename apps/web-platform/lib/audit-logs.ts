import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  exportTooLargeMaxRows,
  isMissingResourceRpcError,
  isRpcError,
  isUnauthenticatedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getMessagesFor } from "./messages";
import { resolveAccessToken } from "./session";

export interface PlatformAuditLogSummary {
  action: string;
  actorName: string;
  actorRole: string;
  /** The operator's primary key, empty for an entry `publiractl` filed. */
  actorUserId: string;
  actorUserPublicId: string;
  createdAt: string;
  outcome: string;
  reason: string;
  targetId: string;
  targetPublicId: string;
  targetName: string;
  targetType: string;
  tenantName: string;
  tenantId: string;
}

export interface ListPlatformAuditLogsInput {
  action?: string;
  /** The operator to narrow to, by primary key. */
  actorUserId?: string;
  /**
   * The same operator by `public_id`, as an address the console wrote before
   * it named operators by key carries it. Without {@link actorUserId} the
   * request names the operator by it, which the API refuses rather than
   * answering every operator's entries.
   */
  actorUserPublicId?: string;
  /** RFC 3339 instants, `createdTo` exclusive, as the API takes them. */
  createdFrom?: string;
  createdTo?: string;
  limit?: number;
  locale: Locale;
  tenantId?: string;
  token?: string;
}

export type ListPlatformAuditLogsResult =
  | {
      auditLogs: PlatformAuditLogSummary[];
      nextToken: string;
      ok: true;
      previousToken: string;
    }
  | {
      auditLogs: PlatformAuditLogSummary[];
      ok: false;
      message: string;
      nextToken: string;
      previousToken: string;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn: boolean;
    };

/**
 * The tag the audit log read is filed under, cleared by every write the API
 * records. `publiractl` records its changes without this console, so the read
 * also declares `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const platformAuditLogsCacheTag = "platform:audit-logs";

/** The value a request names the operator filter by. */
const actorFilterKey = ({
  actorUserId,
  actorUserPublicId,
}: Pick<ListPlatformAuditLogsInput, "actorUserId" | "actorUserPublicId">) =>
  actorUserId?.trim() || actorUserPublicId?.trim() || "";

const listPlatformAuditLogsForSession = async (
  input: ListPlatformAuditLogsInput,
  sid: string
): Promise<CachedRead<ListPlatformAuditLogsResult>> => {
  "use cache: private";
  cacheTag(platformAuditLogsCacheTag);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  if (!sid) {
    dropFailedCacheEntry();
    const t = await getMessagesFor(input.locale);

    return {
      auditLogs: [],
      message: t("errors.rpc.unauthenticated"),
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: true,
    };
  }

  const limit =
    input.limit !== undefined && Number.isFinite(input.limit)
      ? Math.max(1, Math.min(200, Math.trunc(input.limit)))
      : 100;

  try {
    const response = await apiClient.auditLogs.listAuditLogs(
      {
        limit,
        action: input.action?.trim() ?? "",
        actorUserId: actorFilterKey(input),
        createdFrom: input.createdFrom ?? "",
        createdTo: input.createdTo ?? "",
        tenantId: input.tenantId?.trim() ?? "",
        token: input.token ?? "",
      },
      buildSessionHeaders(sid)
    );

    return {
      auditLogs: (response.auditLogs ?? []).map((log) => ({
        action: log.action,
        actorName: log.actorName,
        actorRole: log.actorRole,
        actorUserId: log.actorUserId,
        actorUserPublicId: log.actorUserPublicId,
        createdAt: log.createdAt,
        outcome: log.outcome,
        reason: log.reason,
        targetId: log.targetId,
        targetName: log.targetName,
        targetPublicId: log.targetPublicId ?? "",
        targetType: log.targetType,
        tenantId: log.tenantPublicId ?? "",
        tenantName: log.tenantName ?? "",
      })),
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
    };
  } catch (error) {
    // A failed read must not be cached: the client router would replay it after
    // the API recovers, and a cached `requiresSignIn` would bounce the operator
    // back to /login even once they have signed in again.
    dropFailedCacheEntry();
    const t = await getMessagesFor(input.locale);

    return {
      auditLogs: [],
      message: rpcErrorMessage(error, t("platform.audit.list_failed"), {
        locale: input.locale,
      }),
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** Reads one page of the audit log. */
export const listPlatformAuditLogs = async (
  input: ListPlatformAuditLogsInput
): Promise<ListPlatformAuditLogsResult> =>
  settleCachedRead(
    await listPlatformAuditLogsForSession(input, await resolveAccessToken())
  );

/**
 * The filters the audit log's URLs carry, by the names its query string uses.
 * The days are calendar days of the platform's default time zone, inclusive at
 * both ends, and an empty value leaves its filter off.
 */
export interface AuditLogsPathInput {
  action: string;
  /** The operator by primary key, as the actor filter writes it. */
  actorUserId: string;
  /**
   * The operator's `public_id`: beside {@link actorUserId}, what the actor
   * filter writes with the key; alone, the actor a link made before the
   * filter named.
   */
  actorUserPublicId: string;
  createdFrom: string;
  createdTo: string;
  /** The tenant by public ID, as a tenant's page links to the log. */
  tenantPublicId: string;
}

const auditLogsQuery = (
  {
    action,
    actorUserId,
    actorUserPublicId,
    createdFrom,
    createdTo,
    tenantPublicId,
  }: AuditLogsPathInput,
  token = ""
): string => {
  const search = new URLSearchParams();

  if (tenantPublicId) {
    search.set("tenant_id", tenantPublicId);
  }

  if (actorUserId) {
    search.set("actor_user_id", actorUserId);
  }

  if (actorUserPublicId) {
    search.set("actor_user_public_id", actorUserPublicId);
  }

  if (action) {
    search.set("action", action);
  }

  if (createdFrom) {
    search.set("created_from", createdFrom);
  }

  if (createdTo) {
    search.set("created_to", createdTo);
  }

  if (token) {
    search.set("token", token);
  }

  const query = search.toString();

  return query ? `?${query}` : "";
};

/** The audit log narrowed by `filters`, on the page `token` names. */
export const buildAuditLogsPath = (
  filters: AuditLogsPathInput,
  token = ""
): string => `/audit-logs${auditLogsQuery(filters, token)}`;

/**
 * Where a download is served, under the same query as the list it is taken
 * from. The caller spells out both days, so the file covers the period the
 * screen named whenever the link is opened.
 */
export const buildAuditLogCsvPath = (filters: AuditLogsPathInput): string =>
  `/api/v1/audit-logs/csv${auditLogsQuery(filters)}`;

/** What one download covers: inclusive days and the list's own filters. */
export interface ExportPlatformAuditLogsInput {
  action: string;
  /**
   * The operator by primary key, or by the `public_id` an older address
   * carries, as {@link ListPlatformAuditLogsInput} takes them.
   */
  actorUserId: string;
  actorUserPublicId: string;
  end: string;
  start: string;
  /** The tenant by primary key, as the API filters on it. */
  tenantId: string;
}

export type ExportPlatformAuditLogsResult =
  | { ok: true; csv: Uint8Array<ArrayBuffer> }
  | { ok: false; reason: "missing" | "signedOut" }
  | { maxRows: number; ok: false; reason: "tooLarge" };

/**
 * Every entry of a period as the CSV the API encodes, byte for byte. A period
 * the API refuses is answered as a file that is not there, except one that
 * holds more entries than a file may, which is told apart with the bound so
 * the operator can be told to narrow it.
 */
export const exportPlatformAuditLogs = async (
  input: ExportPlatformAuditLogsInput
): Promise<ExportPlatformAuditLogsResult> => {
  const sid = await resolveAccessToken();

  if (!sid) {
    return { ok: false, reason: "signedOut" };
  }

  try {
    const response = await apiClient.auditLogs.exportAuditLogs(
      {
        action: input.action,
        actorUserId: actorFilterKey(input),
        endDate: input.end,
        startDate: input.start,
        tenantId: input.tenantId,
      },
      buildSessionHeaders(sid)
    );

    return { csv: new Uint8Array(response.csv), ok: true };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return { ok: false, reason: "signedOut" };
    }

    const maxRows = exportTooLargeMaxRows(error);

    if (maxRows !== null) {
      return { maxRows, ok: false, reason: "tooLarge" };
    }

    if (
      isMissingResourceRpcError(error) ||
      isRpcError(error, Code.InvalidArgument)
    ) {
      return { ok: false, reason: "missing" };
    }

    throw error;
  }
};
