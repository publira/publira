import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isMissingResourceRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type {
  Tenant,
  TenantAdminInvitation,
} from "@publira/api-client/platform/types";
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
import { getLocale, getPlatformLocale } from "./locale";
import { getMessagesFor } from "./messages";
import type { PlatformMessageAccessor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { resolveAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";

const loadTenantCopy = async (
  locale: Locale
): Promise<{ locale: Locale; t: PlatformMessageAccessor }> => ({
  locale,
  t: await getMessagesFor(locale),
});

const loadTenantCopyAndSession = async (locale: Locale) => {
  const [{ locale: resolvedLocale, t }, sid] = await Promise.all([
    loadTenantCopy(locale),
    resolveAccessToken(),
  ]);

  return { locale: resolvedLocale, sid, t };
};

export interface PlatformTenantSummary {
  adminDomain: string;
  createdAt: string;
  domain: string;
  imageDomain: string;
  name: string;
  publicId: string;
  status: string;
}

export interface ListPlatformTenantsInput {
  limit?: number;
  name?: string;
  status?: string;
  token?: string;
}

export interface PlatformTenantDetail {
  adminDomain: string;
  createdAt: string;
  domain: string;
  /** The internal ID every write and every read under the tenant sends. */
  id: string;
  imageDomain: string;
  name: string;
  publicId: string;
  status: string;
}

/**
 * The tenant, or why it could not be read.
 *
 * `tenant: null` is the missing / invisible record the caller turns into
 * `notFound()`; `ok: false` is a read that failed, which a 404 would misreport.
 */
export type GetPlatformTenantResult =
  | { ok: true; tenant: PlatformTenantDetail | null }
  | { message: string; ok: false };

export interface PlatformTenantMemberSummary {
  createdAt: string;
  email: string;
  name: string;
  role: string;
  status: string;
  userId: string;
}

export interface PlatformTenantAdminInvitation {
  acceptedAt: string;
  canceledAt: string;
  createdAt: string;
  email: string;
  expiresAt: string;
  id: string;
  /**
   * The role accepting the invitation grants. The list holds the invitations
   * the tenant console sent as well, so it is not always `tenant_admin`.
   */
  role: string;
  status: string;
}

export interface ListPlatformTenantAdminInvitationsInput {
  limit?: number;
  /** The tenant's internal ID. */
  tenantId: string;
  token?: string;
}

export type ListPlatformTenantAdminInvitationsResult =
  | {
      invitations: PlatformTenantAdminInvitation[];
      nextToken: string;
      ok: true;
      previousToken: string;
    }
  | {
      invitations: PlatformTenantAdminInvitation[];
      message: string;
      nextToken: string;
      ok: false;
      previousToken: string;
    };

export interface CreatePlatformTenantInput {
  adminDomain?: string;
  /**
   * UI locale the new tenant starts on. Required: the API rejects a create
   * request that does not name one, so the caller decides the language rather
   * than inheriting whatever the server would have picked.
   */
  defaultLocale: Locale;
  domain: string;
  imageDomain?: string;
  initialAdminEmails?: string[];
  locale: Locale;
  name: string;
  /** The languages the new tenant's site offers, `defaultLocale` among them. */
  supportedLocales: readonly Locale[];
}

export type CreatePlatformTenantResult =
  | { ok: true; publicId?: string }
  | { ok: false; message: string };

export type ListPlatformTenantsResult =
  | {
      nextToken: string;
      ok: true;
      previousToken: string;
      tenants: PlatformTenantSummary[];
    }
  | {
      message: string;
      nextToken: string;
      ok: false;
      previousToken: string;
      tenants: PlatformTenantSummary[];
    };

/** The tag every tenant read is filed under, and every tenant write clears. */
export const platformTenantsCacheTag = "platform:tenants";

/** What {@link listPlatformTenantsForLocale} is keyed on besides the locale. */
interface ListPlatformTenantsQuery {
  limit: number;
  name: string;
  status: string;
  token: string;
}

const listPlatformTenantsForLocale = async (
  locale: Locale,
  query: ListPlatformTenantsQuery
): Promise<CachedRead<ListPlatformTenantsResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformTenantsCacheTag);

  try {
    const response = await apiClient.tenants.listTenants(
      query,
      withServiceHeaders()
    );

    return {
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
      tenants: (response.tenants ?? []).map((tenant) => ({
        adminDomain: tenant.adminDomain,
        createdAt: tenant.createdAt,
        domain: tenant.domain,
        imageDomain: tenant.imageDomain,
        name: tenant.name,
        publicId: tenant.publicId,
        status: tenant.status,
      })),
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the list comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const { t } = await loadTenantCopy(locale);

    return {
      message: rpcErrorMessage(error, t("platform.tenants.list_failed"), {
        locale,
      }),
      nextToken: "",
      ok: false,
      previousToken: "",
      tenants: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the platform's tenants, filtered as the tenant list asks.
 *
 * Read with the service credential: the list is the same for every operator,
 * so one entry per filter serves all of them.
 */
export const listPlatformTenants = async (
  input: ListPlatformTenantsInput = {}
): Promise<ListPlatformTenantsResult> => {
  await verifyPlatformSession();

  return settleCachedRead(
    await listPlatformTenantsForLocale(await getLocale(), {
      limit: input.limit ?? 20,
      name: input.name ?? "",
      status: input.status ?? "",
      token: input.token ?? "",
    })
  );
};

/** The generated `Tenant` fields {@link mapTenant} reads. */
type RawTenant = Pick<
  Tenant,
  | "adminDomain"
  | "createdAt"
  | "domain"
  | "id"
  | "imageDomain"
  | "name"
  | "publicId"
  | "status"
>;

const mapTenant = (tenant?: RawTenant): PlatformTenantDetail | null => {
  if (!tenant) {
    return null;
  }

  return {
    adminDomain: tenant.adminDomain,
    createdAt: tenant.createdAt,
    domain: tenant.domain,
    id: tenant.id,
    imageDomain: tenant.imageDomain,
    name: tenant.name,
    publicId: tenant.publicId,
    status: tenant.status,
  };
};

const getPlatformTenantForLocale = async (
  locale: Locale,
  publicId: string
): Promise<CachedRead<GetPlatformTenantResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformTenantsCacheTag);

  try {
    const response = await apiClient.tenants.getTenant(
      { publicId },
      withServiceHeaders()
    );

    return { ok: true, tenant: mapTenant(response.tenant) };
  } catch (error) {
    // The caller turns `tenant: null` into `notFound()`. Anything else is not
    // a missing tenant, so it stays a failure instead of showing a 404.
    if (isMissingResourceRpcError(error)) {
      return { ok: true, tenant: null };
    }

    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the tenant comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const { t } = await loadTenantCopy(locale);

    return {
      message: rpcErrorMessage(error, t("platform.tenants.get_failed"), {
        locale,
      }),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The session check and the public-ID normalization shared by
 * {@link getPlatformTenant} and {@link getPlatformTenantForCookieLocale}.
 */
const readPlatformTenant = async (
  publicId: string,
  locale: Locale
): Promise<GetPlatformTenantResult> => {
  await verifyPlatformSession();

  const normalized = publicId.trim();

  if (!normalized) {
    return { ok: true, tenant: null };
  }

  return settleCachedRead(await getPlatformTenantForLocale(locale, normalized));
};

/**
 * Resolves the tenant a URL names by its public ID. Everything else about the
 * tenant is addressed by the internal ID this returns.
 *
 * Read with the service credential, like {@link listPlatformTenants}. The
 * locale is the `[locale]` root segment, which keys the cached error copy.
 */
export const getPlatformTenant = async (
  publicId: string
): Promise<GetPlatformTenantResult> =>
  readPlatformTenant(publicId, await getLocale());

/**
 * {@link getPlatformTenant} for the audit-log CSV Route Handler.
 *
 * A Route Handler cannot read the `[locale]` root parameter, so the cached
 * error copy follows the cookie instead.
 */
export const getPlatformTenantForCookieLocale = async (
  publicId: string
): Promise<GetPlatformTenantResult> =>
  readPlatformTenant(publicId, await getPlatformLocale());

export interface ListPlatformTenantMembersInput {
  limit?: number;
  /** The tenant's internal ID. */
  tenantId: string;
  token?: string;
}

export type ListPlatformTenantMembersResult =
  | {
      members: PlatformTenantMemberSummary[];
      nextToken: string;
      ok: true;
      previousToken: string;
    }
  | {
      members: PlatformTenantMemberSummary[];
      message: string;
      nextToken: string;
      ok: false;
      previousToken: string;
    };

/*
 * A tenant's members and invitations are not cached, unlike the tenant itself.
 *
 * An invitee accepts, and a tenant admin changes the staff, in the tenant's
 * own console, which clears no tag here. A cached page answers its next visitor
 * with the old entry while it refetches, however old that entry is, so the
 * operator would be shown an accepted invitation as pending and offered to
 * send it again.
 */

/**
 * One page of a tenant's members, read with the service credential like
 * {@link listPlatformTenants}.
 */
export const listPlatformTenantMembers = async (
  input: ListPlatformTenantMembersInput
): Promise<ListPlatformTenantMembersResult> => {
  await verifyPlatformSession();

  try {
    const response = await apiClient.tenants.listTenantMembers(
      {
        limit: input.limit ?? 20,
        tenantId: input.tenantId.trim(),
        token: input.token ?? "",
      },
      withServiceHeaders()
    );

    return {
      members: (response.members ?? []).map((member) => ({
        createdAt: member.createdAt,
        email: member.email,
        name: member.name,
        role: member.role,
        status: member.status,
        userId: member.userId,
      })),
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    const { locale, t } = await loadTenantCopy(await getLocale());

    return {
      members: [],
      message: rpcErrorMessage(
        error,
        t("platform.tenants.members_list_failed"),
        { locale }
      ),
      nextToken: "",
      ok: false,
      previousToken: "",
    };
  }
};

export type PlatformTenantStatusChangeResult =
  | { ok: true }
  | { message: string; ok: false };

/**
 * Stops serving the tenant: its site, its app, and its console stop working
 * until it is resumed.
 */
export const suspendPlatformTenant = async (
  tenantId: string,
  locale: Locale
): Promise<PlatformTenantStatusChangeResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.tenants.suspendTenant(
      { tenantId },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("platform.tenants.suspend_failed"), {
        locale: resolvedLocale,
        overrides: { "not-found": t("platform.tenants.errors.not_found") },
      }),
      ok: false,
    };
  }
};

/**
 * Serves a suspended tenant again. One marked for deletion is refused, since
 * the worker is about to erase it.
 */
export const resumePlatformTenant = async (
  tenantId: string,
  locale: Locale
): Promise<PlatformTenantStatusChangeResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.tenants.resumeTenant(
      { tenantId },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("platform.tenants.resume_failed"), {
        locale: resolvedLocale,
        overrides: {
          "not-found": t("platform.tenants.errors.not_found"),
          precondition: t("platform.tenants.errors.resume_deleting"),
        },
      }),
      ok: false,
    };
  }
};

export type DeletePlatformTenantResult =
  | { ok: true }
  | { message: string; ok: false };

/**
 * Marks the suspended tenant for the worker to erase. `name` is what the
 * operator typed to confirm it, sent as it was typed: the server compares it
 * with the saved name exactly, so trimming it here would accept a name the
 * operator did not type.
 */
export const deletePlatformTenant = async (
  tenantId: string,
  name: string,
  locale: Locale
): Promise<DeletePlatformTenantResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.tenants.deleteTenant(
      { name, tenantId },
      await stepUpCallOptions(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (rpcErrorHasFieldViolation(error, "name")) {
      return {
        message: t("platform.tenants.errors.delete_name_mismatch"),
        ok: false,
      };
    }

    return {
      message: rpcErrorMessage(error, t("platform.tenants.delete_failed"), {
        locale: resolvedLocale,
        overrides: {
          "not-found": t("platform.tenants.errors.not_found"),
          precondition: t("platform.tenants.errors.delete_not_suspended"),
        },
      }),
      ok: false,
    };
  }
};

/**
 * `already_exists` may name any of the three host fields. The server identifies
 * the rejected field with `google.rpc.BadRequest`, so this wording stays stable
 * when its message changes.
 */
const duplicateDomainMessage = async (
  cause: unknown,
  locale: Locale,
  kind: "create" | "update"
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "admin_domain")) {
    return t("platform.tenants.errors.admin_domain_taken");
  }

  if (rpcErrorHasFieldViolation(cause, "image_domain")) {
    return t("platform.tenants.errors.image_domain_taken");
  }

  if (rpcErrorHasFieldViolation(cause, "domain")) {
    return t("platform.tenants.errors.domain_taken");
  }

  return kind === "create"
    ? t("platform.tenants.errors.duplicate_create")
    : t("platform.tenants.errors.duplicate_update");
};

export const createPlatformTenant = async (
  input: CreatePlatformTenantInput
): Promise<CreatePlatformTenantResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(input.locale);

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  const name = input.name.trim();
  const domain = input.domain.trim();
  const adminDomain = input.adminDomain?.trim() ?? "";
  const imageDomain = input.imageDomain?.trim() ?? "";

  const initialAdminEmails = (input.initialAdminEmails ?? []).flatMap(
    (email) => {
      const trimmed = email.trim();

      return trimmed.length > 0 ? [trimmed] : [];
    }
  );

  try {
    const response = await apiClient.tenants.createTenant(
      {
        adminDomain,
        domain,
        imageDomain,
        initialAdminEmails,
        name,
        defaultLocale: input.defaultLocale,
        supportedLocales: [...input.supportedLocales],
      },
      await stepUpCallOptions(sid)
    );

    return {
      ok: true,
      publicId: response.tenant?.publicId,
    };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const conflict = await duplicateDomainMessage(
      error,
      resolvedLocale,
      "create"
    );

    return {
      message: rpcErrorMessage(error, t("platform.tenants.create_failed"), {
        locale: resolvedLocale,
        overrides: { conflict },
      }),
      ok: false,
    };
  }
};

export type UpdatePlatformTenantResult =
  | { ok: true }
  | { ok: false; message: string };

export type UpdatePlatformTenantMemberRoleResult =
  | { ok: true }
  | { ok: false; message: string };

export interface AddPlatformTenantMemberInput {
  email: string;
  locale: Locale;
  role: string;
  /** The tenant's internal ID. */
  tenantId: string;
}

export type AddPlatformTenantMemberResult =
  | { ok: true }
  | { ok: false; message: string };

export type RemovePlatformTenantMemberResult =
  | { ok: true }
  | { ok: false; message: string };

export type CreateTenantAdminInvitationResult =
  | {
      ok: true;
      invitation?: PlatformTenantAdminInvitation;
      roleGrantedImmediately?: boolean;
    }
  | { ok: false; message: string };

export type UpdateTenantAdminInvitationResult =
  | { ok: true; invitation?: PlatformTenantAdminInvitation }
  | { ok: false; message: string };

/**
 * The generated `TenantAdminInvitation` fields {@link mapInvitation} reads.
 */
type RawTenantAdminInvitation = Pick<
  TenantAdminInvitation,
  | "acceptedAt"
  | "canceledAt"
  | "createdAt"
  | "email"
  | "expiresAt"
  | "id"
  | "role"
  | "status"
>;

const mapInvitation = (
  invitation: RawTenantAdminInvitation
): PlatformTenantAdminInvitation => ({
  acceptedAt: invitation.acceptedAt,
  canceledAt: invitation.canceledAt,
  createdAt: invitation.createdAt,
  email: invitation.email,
  expiresAt: invitation.expiresAt,
  id: invitation.id,
  role: invitation.role,
  status: invitation.status,
});

/**
 * One page of a tenant's invitations, whichever console sent them and whichever
 * role they grant, read uncached like {@link listPlatformTenantMembers}.
 */
export const listPlatformTenantAdminInvitations = async (
  input: ListPlatformTenantAdminInvitationsInput
): Promise<ListPlatformTenantAdminInvitationsResult> => {
  await verifyPlatformSession();

  try {
    const response = await apiClient.tenants.listTenantAdminInvitations(
      {
        limit: input.limit ?? 20,
        tenantId: input.tenantId.trim(),
        token: input.token ?? "",
      },
      withServiceHeaders()
    );

    return {
      invitations: (response.invitations ?? []).map((invitation) =>
        mapInvitation(invitation)
      ),
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    const { locale, t } = await loadTenantCopy(await getLocale());

    return {
      invitations: [],
      message: rpcErrorMessage(
        error,
        t("platform.tenants.invitations_list_failed"),
        { locale }
      ),
      nextToken: "",
      ok: false,
      previousToken: "",
    };
  }
};

export const createPlatformTenantAdminInvitation = async (
  tenantId: string,
  email: string,
  locale: Locale
): Promise<CreateTenantAdminInvitationResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (!tenantId.trim() || !email.trim()) {
    return {
      message: t("platform.common.validation.required"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.tenants.createTenantAdminInvitation(
      {
        email: email.trim().toLowerCase(),
        tenantId: tenantId.trim(),
      },
      await stepUpCallOptions(sid)
    );

    return {
      invitation: response.invitation
        ? mapInvitation(response.invitation)
        : undefined,
      ok: true,
      roleGrantedImmediately: response.roleGrantedImmediately,
    };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("platform.tenants.invite_create_failed"),
        {
          locale: resolvedLocale,
          overrides: {
            // Email is the only free-form field on this call.
            "invalid-argument": t(
              "platform.tenants.errors.invite_email_invalid"
            ),
          },
        }
      ),
      ok: false,
    };
  }
};

export const resendPlatformTenantAdminInvitation = async (
  tenantId: string,
  invitationId: string,
  locale: Locale
): Promise<UpdateTenantAdminInvitationResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (!tenantId.trim() || !invitationId.trim()) {
    return {
      message: t("platform.common.validation.required"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.tenants.resendTenantAdminInvitation(
      {
        invitationId: invitationId.trim(),
        tenantId: tenantId.trim(),
      },
      buildSessionHeaders(sid)
    );

    return {
      invitation: response.invitation
        ? mapInvitation(response.invitation)
        : undefined,
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("platform.tenants.resend_invite_failed"),
        {
          locale: resolvedLocale,
          overrides: {
            "not-found": t("platform.tenants.errors.invite_not_found"),
            precondition: t(
              "platform.tenants.errors.resend_invite_precondition"
            ),
          },
        }
      ),
      ok: false,
    };
  }
};

export const cancelPlatformTenantAdminInvitation = async (
  tenantId: string,
  invitationId: string,
  locale: Locale
): Promise<UpdateTenantAdminInvitationResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (!tenantId.trim() || !invitationId.trim()) {
    return {
      message: t("platform.common.validation.required"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.tenants.cancelTenantAdminInvitation(
      {
        invitationId: invitationId.trim(),
        tenantId: tenantId.trim(),
      },
      buildSessionHeaders(sid)
    );

    return {
      invitation: response.invitation
        ? mapInvitation(response.invitation)
        : undefined,
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("platform.tenants.cancel_invite_failed"),
        {
          locale: resolvedLocale,
          overrides: {
            "not-found": t("platform.tenants.errors.invite_not_found"),
            precondition: t(
              "platform.tenants.errors.cancel_invite_precondition"
            ),
          },
        }
      ),
      ok: false,
    };
  }
};

/**
 * What one console form saves: the name alone, or the domain with the admin
 * domain and the image host. `UpdateTenant` changes only the fields a request
 * carries, so a field the form does not edit is left out rather than sent back
 * as the value the page was rendered with, which another operator may have
 * changed since.
 */
export type PlatformTenantChange =
  | { name: string }
  | { adminDomain: string; domain: string; imageDomain: string };

export const updatePlatformTenant = async (
  tenantId: string,
  change: PlatformTenantChange,
  locale: Locale
): Promise<UpdatePlatformTenantResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  let fields: PlatformTenantChange;

  if ("name" in change) {
    const name = change.name.trim();

    if (!name) {
      return {
        message: t("platform.tenants.validation.name_required"),
        ok: false,
      };
    }

    fields = { name };
  } else {
    const domain = change.domain.trim();

    if (!domain) {
      return {
        message: t("platform.tenants.validation.domain_required"),
        ok: false,
      };
    }

    fields = {
      domain,
      adminDomain: change.adminDomain.trim(),
      imageDomain: change.imageDomain.trim(),
    };
  }

  try {
    await apiClient.tenants.updateTenant(
      { ...fields, tenantId },
      await stepUpCallOptions(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const conflict = await duplicateDomainMessage(
      error,
      resolvedLocale,
      "update"
    );

    return {
      message: rpcErrorMessage(error, t("platform.tenants.update_failed"), {
        locale: resolvedLocale,
        overrides: {
          conflict,
          "not-found": t("platform.tenants.errors.not_found"),
        },
      }),
      ok: false,
    };
  }
};

/**
 * Why an account was refused a role it would be given without an invitation:
 * suspended, or with an address its owner never confirmed, which only an
 * invitation hands over.
 */
const addMemberPreconditionMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.accountSuspended)) {
    return t("platform.tenants.errors.member_account_suspended");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.accountUnconfirmed)) {
    return t("platform.tenants.errors.member_account_unconfirmed");
  }

  return undefined;
};

export const addPlatformTenantMember = async (
  input: AddPlatformTenantMemberInput
): Promise<AddPlatformTenantMemberResult> => {
  const { locale: resolvedLocale, t } = await loadTenantCopy(input.locale);
  const tenantId = input.tenantId.trim();
  const role = input.role.trim();
  const email = input.email.trim();

  if (!tenantId || !email || !role) {
    return {
      message: t("platform.common.validation.required"),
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
    await apiClient.tenants.addTenantMember(
      {
        email: email.toLowerCase(),
        role,
        tenantId,
      },
      await stepUpCallOptions(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("platform.tenants.add_member_failed"), {
        locale: resolvedLocale,
        overrides: {
          conflict: t("platform.tenants.errors.member_already_added"),
          "not-found": t("platform.tenants.errors.user_not_found"),
          precondition: await addMemberPreconditionMessage(
            error,
            resolvedLocale
          ),
        },
      }),
      ok: false,
    };
  }
};

export const updatePlatformTenantMemberRole = async (
  tenantId: string,
  userId: string,
  role: string,
  locale: Locale
): Promise<UpdatePlatformTenantMemberRoleResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (!tenantId.trim() || !userId.trim() || !role.trim()) {
    return {
      message: t("platform.common.validation.required"),
      ok: false,
    };
  }

  try {
    await apiClient.tenants.updateTenantMemberRole(
      {
        role: role.trim(),
        tenantId: tenantId.trim(),
        userId: userId.trim(),
      },
      await stepUpCallOptions(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("platform.tenants.member_role_update_failed"),
        {
          locale: resolvedLocale,
          overrides: {
            "not-found": t("platform.tenants.errors.member_not_found"),
          },
        }
      ),
      ok: false,
    };
  }
};

export const removePlatformTenantMember = async (
  tenantId: string,
  userId: string,
  locale: Locale
): Promise<RemovePlatformTenantMemberResult> => {
  const {
    locale: resolvedLocale,
    sid,
    t,
  } = await loadTenantCopyAndSession(locale);

  if (!sid) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (!tenantId.trim() || !userId.trim()) {
    return {
      message: t("platform.common.validation.required"),
      ok: false,
    };
  }

  try {
    await apiClient.tenants.removeTenantMember(
      {
        tenantId: tenantId.trim(),
        userId: userId.trim(),
      },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("platform.tenants.remove_member_failed"),
        {
          locale: resolvedLocale,
          overrides: {
            "not-found": t("platform.tenants.errors.member_not_found"),
          },
        }
      ),
      ok: false,
    };
  }
};
