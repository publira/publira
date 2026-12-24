/**
 * How an operator proves who they are again while signed in: with their
 * password, a code from their authenticator, or a fresh sign-in to a provider
 * account linked to theirs.
 */

import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import { z } from "zod";

import { apiClient, buildSessionHeaders } from "./api-client";
import { mfaCodeFormSchema } from "./auth-input";
import { getMyIdentities } from "./identities";
import type { PlatformMessageAccessor } from "./messages";
import type { SignInProvider } from "./sign-in-provider";
import { getSignInClients } from "./sign-in-providers";
import type { ProviderIdToken } from "./sign-in-providers";

export type OperatorProof =
  | { password: string }
  | { code: string }
  | { identity: ProviderIdToken };

/** What a form can carry; a sign-in to a provider arrives at its callback instead. */
export type TypedOperatorProof = Exclude<
  OperatorProof,
  { identity: ProviderIdToken }
>;

/** What a form says of a proof it lacked or the API refused. */
export interface ProofRefusal {
  fieldErrors: { code?: string; password?: string };
  message: string;
}

/** The proofs an operator can give, for a form to offer. */
export interface OperatorProofOptions {
  authenticator: boolean;
  password: boolean;
  /** The linked providers the platform still has a client for. */
  providers: SignInProvider[];
}

/**
 * Whether the operator holds an authenticator. A read that fails leaves the
 * other proofs on offer, so the operator is not stopped by it.
 */
const holdsAuthenticator = async (accessToken: string): Promise<boolean> => {
  try {
    const status = await apiClient.auth.getMfaStatus(
      {},
      buildSessionHeaders(accessToken)
    );

    return status.enabled;
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return false;
  }
};

/** The providers of `identities` a fresh sign-in can still be made with. */
export const linkedProviders = (
  identities: readonly { provider: SignInProvider }[],
  clients: readonly { provider: SignInProvider }[]
): SignInProvider[] => {
  const offered = new Set(clients.map(({ provider }) => provider));

  return identities.flatMap(({ provider }) =>
    offered.has(provider) ? [provider] : []
  );
};

/**
 * What the operator `accessToken` signed in can prove themselves with. When
 * their linked accounts cannot be read, the password is offered: most
 * operators have one, and an empty form would leave no way on.
 */
export const getOperatorProofOptions = async (
  accessToken: string
): Promise<OperatorProofOptions> => {
  const [authenticator, clients, identities] = await Promise.all([
    holdsAuthenticator(accessToken),
    getSignInClients(),
    getMyIdentities(),
  ]);

  if (!identities.ok) {
    return { authenticator, password: true, providers: [] };
  }

  return {
    authenticator,
    password: identities.hasPassword,
    providers: linkedProviders(identities.identities, clients),
  };
};

/** Whether there is anything to type, rather than only a provider to sign in to. */
export const hasTypedProof = (proof: OperatorProofOptions): boolean =>
  proof.password || proof.authenticator;

const passwordFieldSchema = z.string().max(1024).catch("");

/**
 * The one proof a form carries: the password typed in, or else the code typed
 * in. `null` when it carries neither.
 */
export const parseTypedProof = (
  formData: FormData
): TypedOperatorProof | null => {
  const password = passwordFieldSchema.parse(formData.get("password") ?? "");

  if (password !== "") {
    return { password };
  }

  const code = mfaCodeFormSchema.safeParse(formData.get("code"));

  return code.success ? { code: code.data } : null;
};

/** What a form says when it was sent without a proof. */
export const missingProofMessage = (
  t: PlatformMessageAccessor,
  formData: FormData
): ProofRefusal => {
  // A field the form does not show is not posted.
  if (formData.has("password")) {
    const message = t("platform.reauthentication.errors.password_required");

    return { fieldErrors: { password: message }, message };
  }

  const message = t("platform.auth.mfa.code_required");

  return { fieldErrors: { code: message }, message };
};

/**
 * What a form says of a proof the API refused, and `null` when that is not why
 * the call failed.
 *
 * Read before anything classifies the error by `Code` alone: a refused code is
 * `unauthenticated`, as a session that is gone is, and only the reason keeps a
 * mistyped digit from signing the operator out.
 */
export const proofRefusal = (
  t: PlatformMessageAccessor,
  cause: unknown
): ProofRefusal | null => {
  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaLocked)) {
    const message = t("platform.auth.mfa.errors.locked");

    return { fieldErrors: { code: message }, message };
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaInvalidCode)) {
    const message = t("platform.auth.mfa.errors.invalid_code");

    return { fieldErrors: { code: message }, message };
  }

  if (rpcErrorHasFieldViolation(cause, "password")) {
    const message = t("platform.reauthentication.errors.invalid_password");

    return { fieldErrors: { password: message }, message };
  }

  return null;
};
