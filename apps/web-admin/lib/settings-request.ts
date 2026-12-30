import { rpcErrorMessage } from "@publira/api-client/error-messages";
import type { RpcErrorMessageOverrides } from "@publira/api-client/error-messages";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { verifyAdminPageSession } from "./admin-page-session";
import { withServiceHeaders, withSessionHeaders } from "./api-client";
import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";

type SessionCallOptions = ReturnType<typeof withSessionHeaders>;

/**
 * A read that failed. It carries no stand-in for what it could not read: a
 * form opened on one would offer to save it over the stored value.
 */
export interface SettingsReadFailure {
  message: string;
  ok: false;
  /** The API rejected the session — the page raises the login redirect. */
  requiresSignIn: boolean;
}

export type SettingsReadResult<TData extends object> =
  | ({ ok: true } & TData)
  | SettingsReadFailure;

/**
 * {@link SettingsReadResult} of a read made with the service credential. It
 * says nothing about the operator's session, which the exported read confirms
 * before the cached body.
 */
export type SharedSettingsReadResult<TData extends object> =
  | ({ ok: true } & TData)
  | Omit<SettingsReadFailure, "requiresSignIn">;

/**
 * What a write answers. A refusal is worded for the operator, with what
 * `TRefusal` adds where the RPC says more; a rejected session throws instead.
 */
export type SettingsRequestResult<
  TData extends object = object,
  TRefusal extends object = object,
> =
  | ({ ok: true } & TData)
  | ({ message: string; ok: false } & Partial<TRefusal>);

interface SettingsRpc<TResponse, TData extends object> {
  /** The copy of a failure nothing more specific describes. */
  failed: (t: AdminMessageAccessor) => string;
  locale: Locale;
  request: (options: SessionCallOptions) => Promise<TResponse>;
  /**
   * What the caller is answered with, or `undefined` for a response that says
   * nothing, which is a failure rather than an empty setting.
   */
  toData: (response: TResponse) => TData | undefined;
}

const readWithSession = async <TResponse, TData extends object>(
  { failed, locale, request, toData }: SettingsRpc<TResponse, TData>,
  sessionId: string,
  onError?: (cause: unknown) => void
): Promise<CachedRead<SettingsReadResult<TData>>> => {
  const t = await getMessagesFor(locale);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const data = toData(await request(withSessionHeaders(sessionId)));

    return data
      ? { ...data, ok: true }
      : { message: failed(t), ok: false, requiresSignIn: false };
  } catch (error) {
    onError?.(error);

    return {
      message: rpcErrorMessage(error, failed(t), { locale }),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The body of a `"use cache: private"` settings read, whose exported caller
 * is {@link settleSettingsRead}. The scope itself stays in the module: what
 * crosses its boundary is serialized, and the functions passed here cannot be.
 *
 * The tags are filed before the first `await`, so an entry carries them
 * however the read ends. A failure is never kept, and never thrown, which
 * would fail the whole request.
 */
export const readSettings = async <TResponse, TData extends object>({
  sessionId,
  tags,
  ...rpc
}: SettingsRpc<TResponse, TData> & {
  sessionId: string;
  tags: readonly [string, ...string[]];
}): Promise<CachedRead<SettingsReadResult<TData>>> => {
  cacheTag(...tags);

  const result = await readWithSession(rpc, sessionId);

  if (!result.ok) {
    dropFailedCacheEntry();
  }

  return result;
};

/**
 * Runs a cached settings read with the operator's session, resolved outside
 * its cache scope, throwing the failure no screen copy describes.
 */
export const settleSettingsRead = async <
  TResult extends { ok: true } | SettingsReadFailure,
>(
  read: (sessionId: string) => Promise<CachedRead<TResult>>
): Promise<TResult> => settleCachedRead(await read(await getAccessToken()));

/**
 * {@link readSettings} for the body of a `"use cache"` read, whose answer is
 * the same for every operator of the tenant: it is made with the service
 * credential, and its exported caller is {@link settleSharedSettingsRead}.
 */
export const readSharedSettings = async <TResponse, TData extends object>({
  failed,
  locale,
  request,
  tags,
  toData,
}: SettingsRpc<TResponse, TData> & {
  tags: readonly [string, ...string[]];
}): Promise<CachedRead<SharedSettingsReadResult<TData>>> => {
  cacheTag(...tags);

  const t = await getMessagesFor(locale);

  try {
    const data = toData(await request(withServiceHeaders()));

    if (data) {
      return { ...data, ok: true };
    }

    dropFailedCacheEntry();

    return { message: failed(t), ok: false };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(error, failed(t), { locale }),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Runs a shared settings read for the screen being rendered, once the operator
 * is confirmed for its tenant, throwing the failure no screen copy describes.
 */
export const settleSharedSettingsRead = async <
  TResult extends { ok: true } | { message: string; ok: false },
>(
  read: (tenantId: string, locale: Locale) => Promise<CachedRead<TResult>>
): Promise<TResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(await read(tenantId, locale));
};

/** {@link readSettings} for a screen that needs the answer past every cache. */
export const readSettingsUncached = async <TResponse, TData extends object>(
  rpc: SettingsRpc<TResponse, TData>
): Promise<SettingsReadResult<TData>> =>
  settleCachedRead(
    await readWithSession(
      rpc,
      await getAccessToken(),
      rethrowUnclassifiedRpcError
    )
  );

/**
 * Sends a settings RPC from a Server Action with the operator's session: a
 * write, or a read a write decides from. A rejected session and a failure
 * nothing describes are thrown, for the Action's own wrapper and the error
 * screen.
 */
export const requestSettings = async <
  TResponse,
  TData extends object,
  TRefusal extends { message: string } = { message: string },
>({
  failed,
  locale,
  overrides,
  refused,
  request,
  stepUp = false,
  toData,
}: SettingsRpc<TResponse, TData> & {
  /** Copy for the categories of failure this RPC gives a meaning of its own. */
  overrides?: (
    cause: unknown,
    t: AdminMessageAccessor
  ) => RpcErrorMessageOverrides;
  /**
   * The answer to a refusal the RPC gives a reason or a field for, or
   * `undefined` to word the failure by its category.
   */
  refused?: (
    cause: unknown,
    t: AdminMessageAccessor
  ) => Promise<TRefusal | undefined> | TRefusal | undefined;
  /** The RPC asks for a recent re-authentication. */
  stepUp?: boolean;
}): Promise<SettingsRequestResult<TData> | ({ ok: false } & TRefusal)> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  const options = stepUp
    ? await stepUpCallOptions(sessionId)
    : withSessionHeaders(sessionId);

  try {
    const data = toData(await request(options));

    return data ? { ...data, ok: true } : { message: failed(t), ok: false };
  } catch (error) {
    if (stepUp) {
      rethrowReauthenticationRequiredRpcError(error);
    }

    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const refusal = await refused?.(error, t);

    return refusal
      ? { ...refusal, ok: false }
      : {
          message: rpcErrorMessage(error, failed(t), {
            locale,
            overrides: overrides?.(error, t),
          }),
          ok: false,
        };
  }
};
