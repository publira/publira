import type { RpcErrorDisposition } from "@publira/api-client/errors";
import { rpcErrorDisposition } from "@publira/api-client/errors";

/** The RPC failures the shared catalog words (`errors.rpc.*`). */
export const RPC_NOTICES = [
  "conflict",
  "forbidden",
  "invalid_argument",
  "not_found",
  "rate_limited",
  "unauthenticated",
  "unavailable",
] as const;

export type RpcNotice = (typeof RPC_NOTICES)[number];

/**
 * `precondition` and `unexpected` have no shared wording, so they are left to
 * the caller's own code, as `rpcErrorMessage` leaves them to its fallback.
 */
const RPC_NOTICE_BY_DISPOSITION: Partial<
  Record<RpcErrorDisposition, RpcNotice>
> = {
  conflict: "conflict",
  forbidden: "forbidden",
  "invalid-argument": "invalid_argument",
  "not-found": "not_found",
  "rate-limited": "rate_limited",
  unauthenticated: "unauthenticated",
  unavailable: "unavailable",
};

/** {@link rpcNotice} for a failure already classified. */
export const rpcDispositionNotice = <const Notice extends string>(
  disposition: RpcErrorDisposition,
  fallback: Notice,
  overrides?: Partial<Record<RpcErrorDisposition, Notice>>
): Notice | RpcNotice =>
  overrides?.[disposition] ??
  RPC_NOTICE_BY_DISPOSITION[disposition] ??
  fallback;

/**
 * What a screen reached by a redirect is told about a caught RPC error: the
 * caller's override for its category, the shared category, or `fallback`. It
 * is `rpcErrorMessage` for a redirect, which carries a code the receiving
 * screen words rather than the sentence itself.
 */
export const rpcNotice = <const Notice extends string>(
  cause: unknown,
  fallback: Notice,
  overrides?: Partial<Record<RpcErrorDisposition, Notice>>
): Notice | RpcNotice =>
  rpcDispositionNotice(rpcErrorDisposition(cause), fallback, overrides);
