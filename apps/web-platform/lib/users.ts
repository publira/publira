import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isMissingResourceRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { EndUser, Tenant } from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  buildSessionHeaders,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import { getLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { resolveAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";
import { platformTenantsCacheTag } from "./tenants";

export interface PlatformEndUserTenant {
  name: string;
  /** The public ID the tenant's page address carries. */
  publicId: string;
}

export interface PlatformEndUserSummary {
  createdAt: string;
  email: string;
  id: string;
  name: string;
  publicId: string;
  status: string;
  /** Absent when the user belongs to no tenant. */
  tenant?: PlatformEndUserTenant;
  /**
   * Whether the account holds a role on its tenant. Only the tenant manages
   * such an account, so the platform API refuses to suspend, unsuspend, or
   * delete it.
   */
  tenantMember: boolean;
}

export interface PlatformTenantFilterOption {
  /** The primary key the users list is narrowed by. */
  id: string;
  name: string;
  publicId: string;
}

export interface ListPlatformEndUsersInput {
  createdAfter?: string;
  createdBefore?: string;
  /**
   * An inbox to narrow to, on every tenant. Sent as typed apart from the
   * surrounding whitespace: the server compares it in its canonical form, so
   * this side does not lowercase it or drop a `+tag`.
   */
  email?: string;
  limit?: number;
  status?: string;
  /** The tenant to narrow to, by primary key. */
  tenantId?: string;
  token?: string;
  userIds?: string[];
}

export type ListPlatformEndUsersResult =
  | {
      nextToken: string;
      ok: true;
      previousToken: string;
      users: PlatformEndUserSummary[];
    }
  | {
      ok: false;
      message: string;
      nextToken: string;
      previousToken: string;
      users: PlatformEndUserSummary[];
    };

const normalizePublicId = (publicId: string): string => publicId.trim();

/** The generated `EndUser` fields {@link mapEndUser} reads. */
type RawEndUser = Pick<
  EndUser,
  | "createdAt"
  | "email"
  | "id"
  | "name"
  | "publicId"
  | "status"
  | "tenantMember"
  | "tenantName"
  | "tenantPublicId"
>;

const mapEndUser = (user: RawEndUser): PlatformEndUserSummary => {
  const tenantPublicId = user.tenantPublicId?.trim() ?? "";
  const tenantName = user.tenantName?.trim() ?? "";

  return {
    createdAt: user.createdAt,
    email: user.email,
    id: user.id,
    name: user.name,
    publicId: user.publicId,
    status: user.status,
    tenant: tenantPublicId
      ? { name: tenantName || tenantPublicId, publicId: tenantPublicId }
      : undefined,
    tenantMember: user.tenantMember,
  };
};

const normalizeUserIds = (input: ListPlatformEndUsersInput): string[] => [
  ...new Set(
    (input.userIds ?? []).flatMap((value) => {
      const trimmed = value.trim();

      return trimmed ? [trimmed] : [];
    })
  ),
];

// One page of ListTenants. The picker searches instead of walking every tenant.
const platformTenantFilterSearchLimit = 20;

// public_id is 12 Base58 characters (`server/internal/publicid`). A query of
// that length may be an exact id, so the picker also tries GetTenant.
const publicIdLength = 12;

/** The generated `Tenant` fields {@link toTenantFilterOption} reads. */
type RawTenantFilterOption = Pick<Tenant, "id" | "name" | "publicId">;

const toTenantFilterOption = (
  tenant: RawTenantFilterOption
): PlatformTenantFilterOption => ({
  id: tenant.id,
  name: tenant.name,
  publicId: tenant.publicId,
});

const mergeTenantFilterOptions = (
  tenants: readonly RawTenantFilterOption[]
): PlatformTenantFilterOption[] => {
  const options: PlatformTenantFilterOption[] = [];
  const seen = new Set<string>();

  for (const tenant of tenants) {
    if (seen.has(tenant.publicId)) {
      continue;
    }

    seen.add(tenant.publicId);
    options.push(toTenantFilterOption(tenant));
  }

  return options;
};

/**
 * The tag every end-user read is filed under. A tenant write that renames a
 * tenant or changes who holds a tenant role clears it too.
 */
export const platformEndUsersCacheTag = "platform:users";

/** What {@link listPlatformEndUsersForLocale} is keyed on besides the locale. */
interface ListPlatformEndUsersQuery {
  createdAfter: string;
  createdBefore: string;
  email: string;
  limit: number;
  status: string;
  tenantId: string;
  token: string;
  userIds: string[];
}

const listPlatformEndUsersForLocale = async (
  locale: Locale,
  query: ListPlatformEndUsersQuery
): Promise<CachedRead<ListPlatformEndUsersResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformEndUsersCacheTag);

  try {
    const response = await apiClient.users.listEndUsers(
      query,
      withServiceHeaders()
    );

    return {
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
      users: (response.users ?? []).map((user) => mapEndUser(user)),
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the list comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.users.list_failed"), {
        locale,
      }),
      nextToken: "",
      ok: false,
      previousToken: "",
      users: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the platform's end users, filtered as the users screen asks.
 *
 * Read with the service credential: the list is the same for every operator,
 * so one entry per filter serves all of them.
 */
export const listPlatformEndUsers = async (
  input: ListPlatformEndUsersInput = {}
): Promise<ListPlatformEndUsersResult> => {
  await verifyPlatformSession();

  return settleCachedRead(
    await listPlatformEndUsersForLocale(await getLocale(), {
      createdAfter: input.createdAfter ?? "",
      createdBefore: input.createdBefore ?? "",
      email: input.email?.trim() ?? "",
      limit: Math.max(1, input.limit ?? 20),
      status: input.status ?? "",
      tenantId: input.tenantId?.trim() ?? "",
      token: input.token ?? "",
      userIds: normalizeUserIds(input),
    })
  );
};

export type SearchPlatformTenantFilterOptionsResult =
  | {
      hasMore: boolean;
      ok: true;
      tenants: PlatformTenantFilterOption[];
    }
  | {
      hasMore: false;
      message: string;
      ok: false;
      tenants: [];
    };

const searchPlatformTenantFilterOptionsForLocale = async (
  locale: Locale,
  normalized: string
): Promise<CachedRead<SearchPlatformTenantFilterOptionsResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformTenantsCacheTag);

  const headers = withServiceHeaders();

  const lookupExactTenant = async () => {
    if (normalized.length !== publicIdLength) {
      return null;
    }

    try {
      return await apiClient.tenants.getTenant(
        { publicId: normalized },
        headers
      );
    } catch (error) {
      if (isMissingResourceRpcError(error)) {
        return null;
      }

      throw error;
    }
  };

  try {
    const [listResponse, exactTenant] = await Promise.all([
      apiClient.tenants.listTenants(
        {
          limit: platformTenantFilterSearchLimit,
          name: normalized,
          status: "",
          token: "",
        },
        headers
      ),
      lookupExactTenant(),
    ]);

    return {
      hasMore: Boolean(listResponse.nextToken),
      ok: true,
      tenants: mergeTenantFilterOptions([
        ...(exactTenant?.tenant ? [exactTenant.tenant] : []),
        ...(listResponse.tenants ?? []),
      ]),
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the suggestions come back as
    // soon as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      hasMore: false,
      message: rpcErrorMessage(
        error,
        t("platform.users.tenant_candidates_failed"),
        { locale }
      ),
      ok: false,
      tenants: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The tenants the users screen's tenant filter suggests for what the operator
 * typed, read with the service credential like the tenant list itself.
 */
export const searchPlatformTenantFilterOptions = async (
  query: string
): Promise<SearchPlatformTenantFilterOptionsResult> => {
  await verifyPlatformSession();

  const normalized = query.trim();

  if (!normalized) {
    return { hasMore: false, ok: true, tenants: [] };
  }

  return settleCachedRead(
    await searchPlatformTenantFilterOptionsForLocale(
      await getLocale(),
      normalized
    )
  );
};

export type GetPlatformEndUserResult =
  | { ok: true; user: PlatformEndUserSummary | null }
  | { ok: false; message: string };

const getPlatformEndUserForLocale = async (
  locale: Locale,
  publicId: string
): Promise<CachedRead<GetPlatformEndUserResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformEndUsersCacheTag);

  try {
    const response = await apiClient.users.getEndUser(
      { publicId },
      withServiceHeaders()
    );

    return {
      ok: true,
      user: response.user ? mapEndUser(response.user) : null,
    };
  } catch (error) {
    // The caller turns `user: null` into `notFound()`. Anything else is not a
    // missing user, so it stays a failure instead of showing a 404.
    if (isMissingResourceRpcError(error)) {
      return { ok: true, user: null };
    }

    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the user comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.users.get_failed"), {
        locale,
      }),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One end user, read with the service credential like
 * {@link listPlatformEndUsers}.
 */
export const getPlatformEndUser = async (
  publicId: string
): Promise<GetPlatformEndUserResult> => {
  await verifyPlatformSession();

  const normalizedPublicId = normalizePublicId(publicId);

  if (!normalizedPublicId) {
    return { ok: true, user: null };
  }

  return settleCachedRead(
    await getPlatformEndUserForLocale(await getLocale(), normalizedPublicId)
  );
};

export type PlatformEndUserStatusChangeResult =
  | { ok: true }
  | { message: string; ok: false };

const changePlatformEndUserStatus = async (
  locale: Locale,
  send: (sid: string) => Promise<void>
): Promise<PlatformEndUserStatusChangeResult> => {
  const [t, sid] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sid) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await send(sid);

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("platform.common.generic_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};

export const suspendPlatformEndUser = (
  userId: string,
  locale: Locale
): Promise<PlatformEndUserStatusChangeResult> =>
  changePlatformEndUserStatus(locale, async (sid) => {
    await apiClient.users.suspendEndUser({ userId }, buildSessionHeaders(sid));
  });

export const unsuspendPlatformEndUser = (
  userId: string,
  locale: Locale
): Promise<PlatformEndUserStatusChangeResult> =>
  changePlatformEndUserStatus(locale, async (sid) => {
    await apiClient.users.unsuspendEndUser(
      { userId },
      buildSessionHeaders(sid)
    );
  });

export const deletePlatformEndUser = async (
  userId: string,
  locale: Locale
): Promise<{ ok: true } | { ok: false; message: string }> => {
  const t = await getMessagesFor(locale);
  const normalizedUserId = userId.trim();

  if (!normalizedUserId) {
    return {
      message: t("platform.users.invalid_id"),
      ok: false,
    };
  }

  const sid = await resolveAccessToken();

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    await apiClient.users.deleteEndUser(
      { userId: normalizedUserId },
      await stepUpCallOptions(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("platform.common.generic_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};
