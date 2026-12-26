import { rpcErrorMessage } from "@publira/api-client/error-messages";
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

import type { AdminMessageAccessor } from "./messages";

export type SettingsRefusalCopy = {
  disposition?: RpcErrorDisposition;
  /** What the operator is told, in their language. */
  message: string;
} & (
  | { field: string; fieldReason?: RpcFieldViolationReason }
  | { reason: RpcErrorReason }
);

export const secretEncryptionUnavailableCopy = (t: AdminMessageAccessor) =>
  ({
    message: t("admin.errors.secret_encryption_unavailable"),
    reason: RPC_ERROR_REASON.secretEncryptionUnavailable,
  }) satisfies SettingsRefusalCopy;

export const settingsFailureMessage = (
  cause: unknown,
  fallback: string,
  locale: Locale,
  rules: readonly SettingsRefusalCopy[] = []
): string => {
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

  return rule ? rule.message : rpcErrorMessage(cause, fallback, { locale });
};
