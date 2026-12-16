import type { AdminReader } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isMissingResourceRpcError,
  RPC_ERROR_REASON,
  rethrowUnclassifiedRpcError,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { READER_STATUSES } from "../app/[tenant_id]/[locale]/(protected)/readers/reader-types";
import type {
  GetReaderResult,
  ListReadersResult,
  ReaderDetail,
  ReaderItem,
  ReaderStatus,
} from "../app/[tenant_id]/[locale]/(protected)/readers/reader-types";
import {
  isUnauthenticatedError,
  rethrowUnauthenticatedRpcError,
} from "./admin-auth-shared";
import { apiClient, withSessionHeaders } from "./api";
import type { CursorPageOptions } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { getMessagesFor } from "./messages";
import { toReaderIconImage } from "./reader-icon";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";

/*
 * Neither read is cached: readers sign up on the storefront, and nothing on
 * that path can drop a cache entry web-admin holds.
 */

const readerStatuses: ReadonlySet<string> = new Set(READER_STATUSES);

/**
 * The stored state, or `inactive` for a value this build does not know, so an
 * account whose state cannot be read is never presented as one in good
 * standing.
 */
const isReaderStatus = (raw: string): raw is ReaderStatus =>
  readerStatuses.has(raw);

const toReaderStatus = (raw: string): ReaderStatus =>
  isReaderStatus(raw) ? raw : "inactive";

/** The generated `AdminReader` fields {@link mapReader} reads. */
type RawReader = Pick<
  AdminReader,
  | "createdAt"
  | "email"
  | "iconImageVariants"
  | "id"
  | "name"
  | "publicId"
  | "role"
  | "status"
>;

export const mapReader = (item: RawReader): ReaderItem => ({
  createdAt: item.createdAt ?? "",
  email: item.email ?? "",
  icon: toReaderIconImage(item.iconImageVariants ?? []),
  id: item.id ?? "",
  name: item.name ?? "",
  publicId: item.publicId ?? "",
  role: item.role ?? "",
  status: toReaderStatus(item.status ?? ""),
});

export interface ListReadersFilters extends CursorPageOptions {
  /** A case-insensitive substring of the name or the email. */
  query?: string;
  /** Only the readers these primary keys name; empty lists every reader. */
  readerIds?: readonly string[];
  /** Empty lists every state. */
  status?: string;
}

/** One page of the tenant's readers, newest sign-up first. */
export const listReaders = async (
  tenantId: string,
  locale: Locale,
  filters: ListReadersFilters = {}
): Promise<ListReadersResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      readers: [],
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.users.listReaders(
      {
        ...cursorPageRequest(filters),
        query: filters.query?.trim() ?? "",
        readerIds: [...(filters.readerIds ?? [])],
        status: filters.status?.trim() ?? "",
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      readers: (response.readers ?? []).map((item) => mapReader(item)),
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      ...emptyCursorPageTokens,
      message: rpcErrorMessage(error, t("admin.readers.list_failed"), {
        locale,
      }),
      ok: false,
      readers: [],
      requiresSignIn: isUnauthenticatedError(error),
    };
  }
};

/** The generated `AdminReader` fields {@link mapReaderDetail} reads. */
type RawReaderDetail = RawReader &
  Pick<AdminReader, "birthDate" | "emailVerifiedAt" | "mfaEnabled">;

const mapReaderDetail = (item: RawReaderDetail): ReaderDetail => ({
  ...mapReader(item),
  birthDate: item.birthDate ?? "",
  emailVerifiedAt: item.emailVerifiedAt ?? "",
  mfaEnabled: item.mfaEnabled ?? false,
});

/** One reader's account. */
export const getReader = async (
  tenantId: string,
  locale: Locale,
  publicId: string
): Promise<GetReaderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.users.getReader(
      { publicId, tenant: { tenantId } },
      withSessionHeaders(sessionId)
    );

    if (!response.reader?.publicId) {
      return {
        message: t("admin.readers.detail_failed"),
        ok: false,
        requiresSignIn: false,
      };
    }

    return { ok: true, reader: mapReaderDetail(response.reader) };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (isMissingResourceRpcError(error)) {
      return { notFound: true, ok: false };
    }

    return {
      message: rpcErrorMessage(error, t("admin.readers.detail_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isUnauthenticatedError(error),
    };
  }
};

export type ReaderModerationAction = "delete" | "suspend" | "unsuspend";

export interface ModerateReaderInput {
  action: ReaderModerationAction;
  readerId: string;
  tenantId: string;
}

export type ModerateReaderResult =
  | { message: string; ok: false }
  | { ok: true };

const callReaderModeration = async (
  input: ModerateReaderInput,
  sessionId: string
): Promise<void> => {
  const request = {
    readerId: input.readerId,
    tenant: { tenantId: input.tenantId },
  };

  const headers = withSessionHeaders(sessionId);

  switch (input.action) {
    case "suspend": {
      await apiClient.users.suspendReader(request, headers);

      return;
    }

    case "unsuspend": {
      await apiClient.users.unsuspendReader(request, headers);

      return;
    }

    default: {
      // Deleting an account asks for a recent re-authentication; suspending
      // one does not.
      await apiClient.users.deleteReader(
        request,
        await stepUpCallOptions(sessionId)
      );
    }
  }
};

const readerModerationFailedMessage = async (
  action: ReaderModerationAction,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (action) {
    case "suspend": {
      return t("admin.readers.suspend_failed");
    }

    case "unsuspend": {
      return t("admin.readers.unsuspend_failed");
    }

    default: {
      return t("admin.readers.delete_failed");
    }
  }
};

/**
 * The wording of a suspend or delete the API refused for a reason staff can do
 * something about. The page withholds both actions on the signed-in
 * administrator's own account, and the last active administrator is refused
 * only when two administrators act on each other at once, so either reason
 * reaches here only when the account changed after the page was drawn.
 * Any other failed precondition keeps the operation's own fallback.
 */
const readerModerationRefusal = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.ownAccount)) {
    return t("admin.readers.own_account");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.lastTenantAdmin)) {
    return t("admin.readers.last_tenant_admin");
  }

  return undefined;
};

export interface SetReaderBirthDateInput {
  /** `YYYY-MM-DD`, or empty to clear the stored date. */
  birthDate: string;
  readerId: string;
  tenantId: string;
}

/**
 * Sets or clears one reader's birth date. A rejected session leaves as a throw
 * so the Action can send the staff member to sign in again.
 */
export const setReaderBirthDate = async (
  input: SetReaderBirthDateInput,
  locale: Locale
): Promise<ModerateReaderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.users.setReaderBirthDate(
      {
        birthDate: input.birthDate,
        readerId: input.readerId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("admin.readers.birth_date_failed"), {
        locale,
        // The date is the only field staff type, so a refusal is about it.
        overrides: {
          "invalid-argument": t("admin.readers.birth_date_invalid"),
        },
      }),
      ok: false,
    };
  }
};

export interface RemoveReaderIconInput {
  readerId: string;
  tenantId: string;
}

/**
 * Leaves one reader's account with no icon. An account that already shows
 * none succeeds the same way, so a removal another member of the staff made
 * first is not reported as a failure. A rejected session leaves as a throw so
 * the Action can send the staff member to sign in again.
 */
export const removeReaderIcon = async (
  input: RemoveReaderIconInput,
  locale: Locale
): Promise<ModerateReaderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.users.removeReaderIcon(
      { readerId: input.readerId, tenant: { tenantId: input.tenantId } },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("admin.readers.icon_remove_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};

export interface ResetReaderMfaInput {
  readerId: string;
  tenantId: string;
}

/**
 * The wording of a removal the API refused for a reason staff can do something
 * about. The page offers the removal only on another account that has two-step
 * verification on, so either refusal reaches here only from a page drawn
 * before something changed: the reader turned it off, another administrator
 * removed it first, or this browser has since signed in as that account.
 */
const resetReaderMfaRefusal = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.ownAccount)) {
    return t("admin.readers.mfa_remove_own_account");
  }

  return t("admin.readers.mfa_remove_not_set_up");
};

/**
 * Removes one reader's two-step verification, so their next sign-in asks for
 * the password alone. A rejected session leaves as a throw so the Action can
 * send the staff member to sign in again.
 */
export const resetReaderMfa = async (
  input: ResetReaderMfaInput,
  locale: Locale
): Promise<ModerateReaderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.users.resetReaderMfa(
      { readerId: input.readerId, tenant: { tenantId: input.tenantId } },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("admin.readers.mfa_remove_failed"), {
        locale,
        overrides: {
          precondition: await resetReaderMfaRefusal(error, locale),
        },
      }),
      ok: false,
    };
  }
};

/**
 * Suspend, unsuspend or delete one reader. A rejected session leaves as a throw
 * so the Action can send the staff member to sign in again.
 */
export const moderateReader = async (
  input: ModerateReaderInput,
  locale: Locale
): Promise<ModerateReaderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await callReaderModeration(input, sessionId);

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        await readerModerationFailedMessage(input.action, locale),
        {
          locale,
          overrides: {
            precondition: await readerModerationRefusal(error, locale),
          },
        }
      ),
      ok: false,
    };
  }
};
