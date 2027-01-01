import {
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type {
  RpcErrorDisposition,
  RpcErrorReason,
  RpcFieldViolationReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { getMessagesFor } from "./messages";

export type SettingsRefusalCopy = {
  disposition?: RpcErrorDisposition;
  /** What the operator is told, in their language. */
  message: string;
} & (
  | { field: string; fieldReason?: RpcFieldViolationReason }
  | { reason: RpcErrorReason }
);

export const secretEncryptionUnavailableCopy = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return {
    message: t("admin.errors.secret_encryption_unavailable"),
    reason: RPC_ERROR_REASON.secretEncryptionUnavailable,
  } satisfies SettingsRefusalCopy;
};

/**
 * The copy of the first of `rules` a refusal matches, as the `refused` of
 * `requestSettings`, or `undefined` for one none of them names.
 */
export const settingsRefusal = (
  cause: unknown,
  rules: readonly SettingsRefusalCopy[]
): { message: string } | undefined => {
  const disposition = rpcErrorDisposition(cause);

  const rule = rules.find((candidate) => {
    if ("field" in candidate) {
      return (
        disposition === (candidate.disposition ?? "invalid-argument") &&
        rpcErrorHasFieldViolation(cause, candidate.field, candidate.fieldReason)
      );
    }

    return (
      disposition === (candidate.disposition ?? "precondition") &&
      rpcErrorHasReason(cause, candidate.reason)
    );
  });

  return rule && { message: rule.message };
};
