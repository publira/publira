import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isMissingResourceRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import type { PlatformOperator } from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";
import { z } from "zod";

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
import { normalizePlatformRole } from "./roles";
import { resolveAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";

const getPlatformOperatorInputSchema = z.object({
  publicId: z.string().trim().min(1).max(255),
});

export interface PlatformOperatorSummary {
  createdAt: string;
  email: string;
  id: string;
  name: string;
  publicId: string;
  role: string;
  status: string;
}

export interface ListPlatformOperatorsInput {
  limit?: number;
  token?: string;
}

export interface CreatePlatformOperatorInput {
  email: string;
  locale: Locale;
  name: string;
  role: string;
}

export type CreatePlatformOperatorResult =
  | { ok: true; publicId?: string }
  | { ok: false; message: string };

export type ListPlatformOperatorsResult =
  | {
      nextToken: string;
      ok: true;
      operators: PlatformOperatorSummary[];
      previousToken: string;
    }
  | {
      message: string;
      nextToken: string;
      ok: false;
      operators: PlatformOperatorSummary[];
      previousToken: string;
    };

/**
 * The operator, or why they could not be read.
 *
 * `operator: null` is the missing record the caller turns into `notFound()`;
 * `ok: false` is a read that failed, which a 404 would misreport.
 */
export type GetPlatformOperatorResult =
  | { ok: true; operator: PlatformOperatorSummary | null }
  | { message: string; ok: false };

/** The generated `PlatformOperator` fields {@link mapOperator} reads. */
type RawPlatformOperator = Pick<
  PlatformOperator,
  "createdAt" | "email" | "id" | "name" | "publicId" | "role" | "status"
>;

const mapOperator = (
  operator: RawPlatformOperator
): PlatformOperatorSummary => ({
  createdAt: operator.createdAt,
  email: operator.email,
  id: operator.id,
  name: operator.name,
  publicId: operator.publicId,
  role: normalizePlatformRole(operator.role),
  status: operator.status,
});

/** The tag every operator read is filed under, and every operator write clears. */
export const platformOperatorsCacheTag = "platform:operators";

const listPlatformOperatorsForLocale = async (
  locale: Locale,
  limit: number,
  token: string
): Promise<CachedRead<ListPlatformOperatorsResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformOperatorsCacheTag);

  try {
    const response = await apiClient.operators.listOperators(
      { limit, token },
      withServiceHeaders()
    );

    return {
      nextToken: response.nextToken ?? "",
      ok: true,
      operators: (response.operators ?? []).map(mapOperator),
      previousToken: response.previousToken ?? "",
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the list comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.operators.list_failed"), {
        locale,
      }),
      nextToken: "",
      ok: false,
      operators: [],
      previousToken: "",
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the platform's operators.
 *
 * Read with the service credential: the list is the same for every operator,
 * so one entry serves all of them.
 */
export const listPlatformOperators = async (
  input: ListPlatformOperatorsInput = {}
): Promise<ListPlatformOperatorsResult> => {
  await verifyPlatformSession();

  return settleCachedRead(
    await listPlatformOperatorsForLocale(
      await getLocale(),
      input.limit ?? 20,
      input.token ?? ""
    )
  );
};

export type ListAllPlatformOperatorsResult =
  | { ok: true; operators: PlatformOperatorSummary[] }
  | { message: string; ok: false; operators: PlatformOperatorSummary[] };

const listAllPlatformOperatorsForLocale = async (
  locale: Locale
): Promise<CachedRead<ListAllPlatformOperatorsResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformOperatorsCacheTag);

  const t = await getMessagesFor(locale);

  try {
    const operators: PlatformOperatorSummary[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.operators.listOperators(
          { limit, token },
          withServiceHeaders()
        );

        return {
          items: response.operators ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          operators.push(mapOperator(item));
        }
      }
    );

    // A picker offering part of the operators would read as all of them.
    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        message: t("platform.operators.list_failed"),
        ok: false,
        operators: [],
      };
    }

    return { ok: true, operators };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the list comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(error, t("platform.operators.list_failed"), {
        locale,
      }),
      ok: false,
      operators: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Every operator of the platform, deactivated ones included, for a picker
 * that offers each of them. Read with the service credential, as
 * {@link listPlatformOperators} is.
 */
export const listAllPlatformOperators =
  async (): Promise<ListAllPlatformOperatorsResult> => {
    await verifyPlatformSession();

    return settleCachedRead(
      await listAllPlatformOperatorsForLocale(await getLocale())
    );
  };

export const createPlatformOperator = async (
  input: CreatePlatformOperatorInput
): Promise<CreatePlatformOperatorResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(input.locale);

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.operators.createOperator(
      { email: input.email, name: input.name, role: input.role },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true, publicId: response.operator?.publicId };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);
    const t = await getMessagesFor(input.locale);

    return {
      message: rpcErrorMessage(error, t("platform.common.generic_failed"), {
        locale: input.locale,
        overrides: {
          conflict: t("platform.operators.errors.email_taken"),
        },
      }),
      ok: false,
    };
  }
};

export type PlatformOperatorStatusChangeResult =
  | { ok: true }
  | { message: string; ok: false };

/**
 * Sends one status change for an operator and words its refusal. A failed
 * precondition means the operator is no longer in the status the change
 * starts from, which `precondition` says for that change.
 */
const changePlatformOperatorStatus = async (
  locale: Locale,
  send: (sessionId: string) => Promise<void>,
  precondition: string
): Promise<PlatformOperatorStatusChangeResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await send(sessionId);

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("platform.common.generic_failed"), {
        locale,
        overrides: { precondition },
      }),
      ok: false,
    };
  }
};

export const suspendPlatformOperator = async (
  operatorId: string,
  locale: Locale
): Promise<PlatformOperatorStatusChangeResult> => {
  const t = await getMessagesFor(locale);

  return changePlatformOperatorStatus(
    locale,
    async (sessionId) => {
      await apiClient.operators.suspendOperator(
        { operatorId },
        buildSessionHeaders(sessionId)
      );
    },
    t("platform.operators.errors.suspend_not_active")
  );
};

export const unsuspendPlatformOperator = async (
  operatorId: string,
  locale: Locale
): Promise<PlatformOperatorStatusChangeResult> => {
  const t = await getMessagesFor(locale);

  return changePlatformOperatorStatus(
    locale,
    async (sessionId) => {
      await apiClient.operators.unsuspendOperator(
        { operatorId },
        buildSessionHeaders(sessionId)
      );
    },
    t("platform.operators.errors.resume_not_suspended")
  );
};

const getPlatformOperatorForLocale = async (
  locale: Locale,
  publicId: string
): Promise<CachedRead<GetPlatformOperatorResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformOperatorsCacheTag);

  try {
    const response = await apiClient.operators.getOperator(
      { publicId },
      withServiceHeaders()
    );

    return {
      ok: true,
      operator: response.operator ? mapOperator(response.operator) : null,
    };
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { ok: true, operator: null };
    }

    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the operator comes back as
    // soon as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.operators.get_failed"), {
        locale,
      }),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One operator, read with the service credential like
 * {@link listPlatformOperators}.
 */
export const getPlatformOperator = async (
  publicId: string
): Promise<GetPlatformOperatorResult> => {
  await verifyPlatformSession();

  const parsed = getPlatformOperatorInputSchema.safeParse({ publicId });

  if (!parsed.success) {
    // Same answer as a missing operator: the URL is not a resource, and
    // wording that said "malformed" would only help an attacker probe which
    // strings the server accepts.
    return { ok: true, operator: null };
  }

  return settleCachedRead(
    await getPlatformOperatorForLocale(await getLocale(), parsed.data.publicId)
  );
};

export interface UpdatePlatformOperatorRoleInput {
  locale: Locale;
  operatorId: string;
  role: string;
}

export type UpdatePlatformOperatorRoleResult =
  | { ok: true }
  | { ok: false; message: string };

export const updatePlatformOperatorRole = async (
  input: UpdatePlatformOperatorRoleInput
): Promise<UpdatePlatformOperatorRoleResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(input.locale);

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    await apiClient.operators.updateOperatorRole(
      { operatorId: input.operatorId, role: input.role },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);
    const t = await getMessagesFor(input.locale);

    return {
      message: rpcErrorMessage(error, t("platform.common.generic_failed"), {
        locale: input.locale,
      }),
      ok: false,
    };
  }
};

export const deactivatePlatformOperator = async (
  operatorId: string,
  locale: Locale
): Promise<PlatformOperatorStatusChangeResult> => {
  const t = await getMessagesFor(locale);

  return changePlatformOperatorStatus(
    locale,
    async (sessionId) => {
      await apiClient.operators.deactivateOperator(
        { operatorId },
        await stepUpCallOptions(sessionId)
      );
    },
    t("platform.operators.errors.deactivate_already_inactive")
  );
};
