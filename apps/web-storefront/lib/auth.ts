import {
  isAccountSuspendedRpcError,
  isExpectedNullableRpcError,
  isLegalPageAgreementRequiredRpcError,
  isRejectedRequestRpcError,
  isSignUpClosedRpcError,
  isUnauthenticatedRpcError,
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { RpcErrorDisposition } from "@publira/api-client/errors";
import { IdentityProvider } from "@publira/api-client/public/auth";
import type { LinkedIdentity, Passkey } from "@publira/api-client/public/auth";
import type {
  NotificationPreferences,
  User,
} from "@publira/api-client/public/types";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { toLoginDevice } from "@publira/web-session";
import type { LoginDevice } from "@publira/web-session";
import { cacheTag } from "next/cache";
import pRetry, { AbortError } from "p-retry";

import { toAccountIcon } from "./account-icon";
import {
  apiClient,
  buildClientAddressHeaders,
  buildSessionHeaders,
} from "./api-client";
import { applyOutsideChangeCacheLife } from "./cached-read";
import { mfaCodeRefusalOf, toPublicMfaChallenge } from "./mfa-shared";
import type { MfaCodeRefusal, PublicMfaChallenge } from "./mfa-shared";
import { resolveAccessToken } from "./session";
import type { SignInProvider } from "./sign-in-provider";

export {
  PUBLIC_SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
} from "./auth-shared";

export interface PublicCurrentUser {
  name: string;
  publicId: string;
}

/**
 * An access token and the moment it stops being one.
 *
 * The expiry is a `Date` because it ends up as the session cookie's `expires`,
 * which the Next.js cookie API types that way. Every other timestamp in
 * web-storefront is a `Temporal` instant.
 */
export interface PublicSession {
  accessToken: string;
  expiresAt: Date;
}

/** The stored rendition of a reader's icon. */
export interface AccountIcon {
  height: number;
  url: string;
  width: number;
}

export interface MeInfo {
  /** `YYYY-MM-DD`, and empty when the reader has given none. */
  birthDate: string;
  /** The address the account signs in with. */
  email: string;
  /**
   * The icon the account shows, or `null` for one that shows none. Its URL
   * stops answering once the icon is replaced or removed, so it is read with
   * the account rather than kept.
   */
  icon: AccountIcon | null;
  /**
   * The tenant preset the account shows, so a preset picker can mark it, or
   * `null` for an account that shows an upload or no icon.
   */
  iconPresetId: string | null;
  name: string;
  publicId: string;
  role: string;
}

/**
 * What the profile form may write. An empty `birthDate` leaves the stored one
 * alone; the date is written once, and `UpdateMe` refuses a second write.
 */
export interface ProfileUpdate {
  birthDate: string;
  name: string;
}

/** What the sign-up form collects. `birthDate` is empty when it did not ask. */
export interface SignupInput {
  /** The published versions of the pages the reader agreed to. */
  agreedPageVersionIds: string[];
  birthDate: string;
  email: string;
  name: string;
  password: string;
  tenantId: string;
}

/**
 * Which notifications reach the reader on each channel, one cell per category
 * and channel the server delivers, named as `NotificationPreferences` names
 * them.
 */
export interface NotificationPreferenceCells {
  announcementsEmailEnabled: boolean;
  announcementsInboxEnabled: boolean;
  announcementsMobilePushEnabled: boolean;
  announcementsWebPushEnabled: boolean;
  commentsEmailEnabled: boolean;
  commentsInboxEnabled: boolean;
  followedCreatorsEmailEnabled: boolean;
  followedCreatorsInboxEnabled: boolean;
  followedCreatorsMobilePushEnabled: boolean;
  followedCreatorsWebPushEnabled: boolean;
  followedEpisodesEmailEnabled: boolean;
  followedEpisodesInboxEnabled: boolean;
  followedEpisodesMobilePushEnabled: boolean;
  followedEpisodesWebPushEnabled: boolean;
}

/**
 * The generated `NotificationPreferences` fields
 * {@link toNotificationPreferenceCells} reads, so a cell renamed or removed in
 * the proto fails here rather than reading as a cell that is always on.
 */
type RawNotificationPreferences = Pick<
  NotificationPreferences,
  keyof NotificationPreferenceCells
>;

/**
 * What a reader who has saved nothing reads: every cell on, except the
 * announcement push cells, which the server starts off.
 */
export const UNSAVED_NOTIFICATION_PREFERENCE_CELLS: NotificationPreferenceCells =
  {
    announcementsEmailEnabled: true,
    announcementsInboxEnabled: true,
    announcementsMobilePushEnabled: false,
    announcementsWebPushEnabled: false,
    commentsEmailEnabled: true,
    commentsInboxEnabled: true,
    followedCreatorsEmailEnabled: true,
    followedCreatorsInboxEnabled: true,
    followedCreatorsMobilePushEnabled: true,
    followedCreatorsWebPushEnabled: true,
    followedEpisodesEmailEnabled: true,
    followedEpisodesInboxEnabled: true,
    followedEpisodesMobilePushEnabled: true,
    followedEpisodesWebPushEnabled: true,
  };

/**
 * A response without the message reads as
 * {@link UNSAVED_NOTIFICATION_PREFERENCE_CELLS}, which is what the server
 * answers for a reader who has saved nothing.
 */
const toNotificationPreferenceCells = (
  preferences?: RawNotificationPreferences
): NotificationPreferenceCells => {
  const cells = { ...UNSAVED_NOTIFICATION_PREFERENCE_CELLS };

  if (!preferences) {
    return cells;
  }

  // SAFETY: `cells` is a fresh copy of UNSAVED_NOTIFICATION_PREFERENCE_CELLS,
  // so its own keys are exactly the keys of NotificationPreferenceCells.
  for (const cell of Object.keys(
    cells
  ) as (keyof NotificationPreferenceCells)[]) {
    cells[cell] = preferences[cell];
  }

  return cells;
};

/** Why the API turned a password sign-in away; {@link PublicLoginResult}. */
export type PublicLoginRefusal = "credentials" | "rate-limited" | "suspended";

/**
 * What a password sign-in came to. A right password for an account that holds
 * an authenticator earns a challenge instead of a session, which the code step
 * settles. A refused one says whether the credentials were wrong, too many
 * attempts had been made for the password to be checked at all, or the right
 * password belongs to a suspended account: neither of the last two is a reason
 * to tell the reader their password is wrong.
 *
 * A session and a challenge both carry the login device the right password was
 * issued, for the next password sign-in from this browser to present, or
 * `null` from a server that issues none.
 */
export type PublicLoginResult =
  | { device: LoginDevice | null; ok: true; session: PublicSession }
  | {
      device: LoginDevice | null;
      mfaChallenge: PublicMfaChallenge;
      ok: true;
    }
  | { ok: false; refusal: PublicLoginRefusal };

/**
 * Sign in with a password. `deviceToken` is the login device token this
 * browser holds, empty when it holds none.
 */
export const loginPublic = async (
  email: string,
  password: string,
  tenantId: string,
  deviceToken: string
): Promise<PublicLoginResult> => {
  try {
    const response = await apiClient.auth.login(
      {
        deviceToken,
        email,
        password,
        tenant: { tenantId },
      },
      await buildClientAddressHeaders()
    );

    const device = toLoginDevice(response.device);
    const mfaChallenge = toPublicMfaChallenge(response.mfaChallenge);

    if (mfaChallenge) {
      return { device, mfaChallenge, ok: true };
    }

    const { token: accessToken, expiresAt } = response.accessToken ?? {};

    if (!accessToken || !expiresAt) {
      return { ok: false, refusal: "credentials" };
    }

    return {
      device,
      ok: true,
      session: { accessToken, expiresAt: new Date(expiresAt) },
    };
  } catch (error) {
    if (isAccountSuspendedRpcError(error)) {
      return { ok: false, refusal: "suspended" };
    }

    if (isRejectedRequestRpcError(error)) {
      return {
        ok: false,
        refusal:
          rpcErrorDisposition(error) === "rate-limited"
            ? "rate-limited"
            : "credentials",
      };
    }

    throw error;
  }
};

export type VerifyMfaOutcome =
  | {
      kind: "signed_in";
      /** How many recovery codes are left, read only after one was used. */
      remainingRecoveryCodes: number;
      recoveryCodeUsed: boolean;
      session: PublicSession;
    }
  | { kind: "refused"; refusal: MfaCodeRefusal }
  /**
   * The challenge is over: it expired, bought a session already, or names an
   * account that changed its password or can no longer sign in since. The
   * reader signs in again.
   */
  | { kind: "expired" };

/** Exchange the challenge a sign-in answered, and a code, for a session. */
export const verifyMfaPublic = async (
  tenantId: string,
  challengeToken: string,
  code: string
): Promise<VerifyMfaOutcome> => {
  try {
    const response = await apiClient.auth.verifyMfa(
      { challengeToken, code, tenant: { tenantId } },
      await buildClientAddressHeaders()
    );

    const { token: accessToken, expiresAt } = response.accessToken ?? {};

    if (!(accessToken && expiresAt)) {
      throw new Error("VerifyMfa answered without an access token");
    }

    return {
      kind: "signed_in",
      recoveryCodeUsed: response.recoveryCodeUsed,
      remainingRecoveryCodes: response.remainingRecoveryCodes,
      session: { accessToken, expiresAt: new Date(expiresAt) },
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    const refusal = mfaCodeRefusalOf(error);

    if (refusal) {
      return { kind: "refused", refusal };
    }

    return { kind: "expired" };
  }
};

/**
 * Why the API turned a passkey sign-in away. As with a password, too many
 * attempts is told apart from the rest: it came before the passkey was
 * checked, so it says nothing about the passkey.
 */
export type PasskeyLoginRefusal = "rate-limited" | "refused";

/** The options the browser asks the authenticator with, as JSON. */
export type PasskeyLoginStartResult =
  | { ok: true; optionsJson: string }
  | { ok: false; refusal: PasskeyLoginRefusal };

/**
 * A finished passkey sign-in can also be refused because the passkey it
 * verified belongs to a suspended account, which no other way of signing in
 * gets past either.
 */
export type PasskeyLoginResult =
  | { ok: true; session: PublicSession }
  | { ok: false; refusal: PasskeyLoginRefusal | "suspended" };

const passkeyLoginRefusal = (cause: unknown): PasskeyLoginRefusal => {
  if (!isRejectedRequestRpcError(cause)) {
    throw cause;
  }

  return rpcErrorDisposition(cause) === "rate-limited"
    ? "rate-limited"
    : "refused";
};

/**
 * Begin a sign-in with a passkey alone. The options name no account, so the
 * browser offers whichever passkey the reader holds for the site. A begin
 * spends none of the sign-in attempts of the reader's address, which is what
 * lets the sign-in page begin one whenever it opens.
 */
export const beginPasskeyLoginPublic = async (
  tenantId: string
): Promise<PasskeyLoginStartResult> => {
  try {
    const response = await apiClient.auth.beginPasskeyLogin(
      { tenant: { tenantId } },
      await buildClientAddressHeaders()
    );

    return { ok: true, optionsJson: response.requestOptionsJson };
  } catch (error) {
    return { ok: false, refusal: passkeyLoginRefusal(error) };
  }
};

/**
 * Exchange the assertion the browser made over a challenge
 * {@link beginPasskeyLoginPublic} issued for a session. A passkey the site
 * does not know, a spent or expired challenge, and an account waiting for its
 * address to be confirmed are all one refusal: the reader's way forward is the
 * same for each. A suspended account is told apart, because trying again or
 * signing in with a password is refused too.
 */
export const finishPasskeyLoginPublic = async (
  tenantId: string,
  credentialJson: string
): Promise<PasskeyLoginResult> => {
  try {
    const response = await apiClient.auth.finishPasskeyLogin(
      { credentialJson, tenant: { tenantId } },
      await buildClientAddressHeaders()
    );

    const { token: accessToken, expiresAt } = response.accessToken ?? {};

    if (!accessToken || !expiresAt) {
      return { ok: false, refusal: "refused" };
    }

    return {
      ok: true,
      session: { accessToken, expiresAt: new Date(expiresAt) },
    };
  } catch (error) {
    if (isAccountSuspendedRpcError(error)) {
      return { ok: false, refusal: "suspended" };
    }

    return { ok: false, refusal: passkeyLoginRefusal(error) };
  }
};

const IDENTITY_PROVIDERS: Record<SignInProvider, IdentityProvider> = {
  apple: IdentityProvider.APPLE,
  google: IdentityProvider.GOOGLE,
  microsoft: IdentityProvider.MICROSOFT,
};

const toSignInProvider = (
  provider: IdentityProvider
): SignInProvider | null => {
  switch (provider) {
    case IdentityProvider.APPLE: {
      return "apple";
    }

    case IdentityProvider.GOOGLE: {
      return "google";
    }

    case IdentityProvider.MICROSOFT: {
      return "microsoft";
    }

    default: {
      return null;
    }
  }
};

/** An ID token a provider issued, and what the API needs beside it. */
export interface IdTokenSignIn {
  /** Apple's authorization code, and empty from the other providers. */
  authorizationCode: string;
  idToken: string;
  nonce: string;
  provider: SignInProvider;
  /** The `redirect_uri` the authorization request was sent with. */
  redirectUri: string;
}

/** Read only when the sign-in creates the account. */
export interface IdTokenSignUp {
  agreedPageVersionIds: string[];
  birthDate: string;
  name: string;
}

export type IdTokenSignInOutcome =
  | { kind: "signed_in"; session: PublicSession }
  /** The account holds an authenticator, whose code the code step asks for. */
  | { challenge: PublicMfaChallenge; kind: "mfa_required" }
  /** No account matched, and the tenant asks for consent before one is made. */
  | { kind: "consent_required" }
  /** No account matched, and the tenant has closed sign-up. */
  | { kind: "sign_up_closed" }
  | { error: unknown; kind: "refused" };

/**
 * Sign a reader in with an ID token, creating the account on the first sign-in.
 *
 * A consent the tenant asks for and did not get is `invalid_argument` on
 * `agreed_page_version_ids`, and the API leaves the nonce unspent then, so the
 * caller asks for it and sends the same token again.
 */
export const loginWithIdToken = async (
  tenantId: string,
  signIn: IdTokenSignIn,
  signUp?: IdTokenSignUp
): Promise<IdTokenSignInOutcome> => {
  try {
    const response = await apiClient.auth.loginWithIdToken(
      {
        agreedPageVersionIds: signUp?.agreedPageVersionIds ?? [],
        authorizationCode: signIn.authorizationCode,
        birthDate: signUp?.birthDate ?? "",
        idToken: signIn.idToken,
        name: signUp?.name ?? "",
        nonce: signIn.nonce,
        provider: IDENTITY_PROVIDERS[signIn.provider],
        redirectUri: signIn.redirectUri,
        tenant: { tenantId },
      },
      await buildClientAddressHeaders()
    );

    const challenge = toPublicMfaChallenge(response.mfaChallenge);

    if (challenge) {
      return { challenge, kind: "mfa_required" };
    }

    const { token: accessToken, expiresAt } = response.accessToken ?? {};

    if (!accessToken || !expiresAt) {
      throw new Error("LoginWithIdToken answered without an access token");
    }

    return {
      kind: "signed_in",
      session: { accessToken, expiresAt: new Date(expiresAt) },
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (
      rpcErrorDisposition(error) === "invalid-argument" &&
      rpcErrorHasFieldViolation(error, "agreed_page_version_ids")
    ) {
      return { kind: "consent_required" };
    }

    if (isSignUpClosedRpcError(error)) {
      return { kind: "sign_up_closed" };
    }

    return { error, kind: "refused" };
  }
};

/** The generated `LinkedIdentity` fields {@link listMyIdentities} reads. */
type RawLinkedIdentity = Pick<
  LinkedIdentity,
  "email" | "linkedAt" | "provider"
>;

export interface MyIdentity {
  /**
   * The address the provider's account carried when it was linked. Empty where
   * it carried none, as a Microsoft account may.
   */
  email: string;
  /** RFC 3339. */
  linkedAt: string;
  provider: SignInProvider;
}

export interface MyIdentities {
  /**
   * True when the reader holds a passkey for the site. It confirms a deletion
   * or an email change in place of a password, and it signs the reader in, so
   * an account without a password may unlink its last provider.
   */
  hasPasskey: boolean;
  /**
   * False for an account a provider sign-in created: it confirms a deletion
   * with a fresh sign-in, and keeps its last way to sign in.
   */
  hasPassword: boolean;
  identities: MyIdentity[];
}

const toMyIdentities = (identities: RawLinkedIdentity[]): MyIdentity[] =>
  identities.flatMap((identity) => {
    const provider = toSignInProvider(identity.provider);

    return provider
      ? [{ email: identity.email, linkedAt: identity.linkedAt, provider }]
      : [];
  });

export const listMyIdentities = async (
  tenantId: string,
  accessToken?: string
): Promise<MyIdentities | null> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return null;
  }

  try {
    const response = await apiClient.auth.listMyIdentities(
      { tenant: { tenantId } },
      buildSessionHeaders(sid)
    );

    return {
      hasPasskey: response.hasPasskey,
      hasPassword: response.hasPassword,
      identities: toMyIdentities(response.identities),
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    if (isExpectedNullableRpcError(error)) {
      return null;
    }

    throw error;
  }
};

/**
 * The request fields an {@link AccountConfirmation} fills in, for the RPCs
 * that take it beside their own `provider`: the provider of a fresh sign-in
 * is then `confirmationProvider`.
 */
const unlinkConfirmationFields = (confirmation: AccountConfirmation) => {
  if ("password" in confirmation) {
    return { password: confirmation.password };
  }

  if ("passkeyCredential" in confirmation) {
    return { passkeyCredentialJson: confirmation.passkeyCredential };
  }

  return {
    confirmationProvider: IDENTITY_PROVIDERS[confirmation.provider],
    idToken: confirmation.idToken,
    nonce: confirmation.nonce,
  };
};

/**
 * Unlink a provider from the signed-in reader's account, confirmed as an
 * email change is. The API refuses to take the last one from an account
 * without a password, and a confirmation that does not verify, which both
 * come back as the error for the form to word.
 */
export const unlinkMyIdentity = async (
  tenantId: string,
  provider: SignInProvider,
  confirmation: AccountConfirmation,
  accessToken?: string
): Promise<{ ok: true } | { error: unknown; ok: false }> => {
  const sid = await resolveAccessToken(accessToken);

  try {
    await apiClient.auth.unlinkIdentity(
      {
        provider: IDENTITY_PROVIDERS[provider],
        tenant: { tenantId },
        ...unlinkConfirmationFields(confirmation),
      },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return { error, ok: false };
  }
};

/**
 * What became of linking a provider account. The two refusals the API names
 * have their own kinds: `linked_to_another_account` where the provider account
 * signs in to another reader, and `provider_already_linked` where this account
 * has an account of that provider linked. Any other refusal is `refused`, with
 * the error for the caller to word.
 */
export type LinkIdentityOutcome =
  | { kind: "linked" }
  | { kind: "linked_to_another_account" }
  | { kind: "provider_already_linked" }
  | { error: unknown; kind: "refused" };

/**
 * Link the provider account of a fresh sign-in to the signed-in reader's
 * account, whatever address the provider carries.
 */
export const linkMyIdentity = async (
  tenantId: string,
  signIn: IdTokenSignIn,
  accessToken?: string
): Promise<LinkIdentityOutcome> => {
  const sid = await resolveAccessToken(accessToken);

  try {
    await apiClient.auth.linkIdentity(
      {
        authorizationCode: signIn.authorizationCode,
        idToken: signIn.idToken,
        nonce: signIn.nonce,
        provider: IDENTITY_PROVIDERS[signIn.provider],
        redirectUri: signIn.redirectUri,
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    return { kind: "linked" };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    if (rpcErrorDisposition(error) === "precondition") {
      if (
        rpcErrorHasReason(
          error,
          RPC_ERROR_REASON.identityLinkedToAnotherAccount
        )
      ) {
        return { kind: "linked_to_another_account" };
      }

      if (rpcErrorHasReason(error, RPC_ERROR_REASON.providerAlreadyLinked)) {
        return { kind: "provider_already_linked" };
      }
    }

    return { error, kind: "refused" };
  }
};

/** The generated `Passkey` fields {@link toMyPasskey} reads. */
type RawPasskey = Pick<Passkey, "createdAt" | "id" | "lastUsedAt" | "name">;

/** A passkey the reader signs in to the site with. */
export interface MyPasskey {
  /** RFC 3339. */
  createdAt: string;
  id: string;
  /** RFC 3339, and empty until it first signs the reader in or confirms a step. */
  lastUsedAt: string;
  /** Empty until the reader names it. */
  name: string;
}

const toMyPasskey = (passkey: RawPasskey): MyPasskey => ({
  createdAt: passkey.createdAt,
  id: passkey.id,
  lastUsedAt: passkey.lastUsedAt,
  name: passkey.name,
});

/**
 * A change to the reader's passkeys the API refused, with the error for the
 * form to word. A session the API rejects is not one: it is rethrown for the
 * caller's reauthentication to handle, as is anything unclassified.
 */
export type PasskeyChangeOutcome<Result extends object = object> =
  | ({ ok: true } & Result)
  | { error: unknown; ok: false };

const passkeyChangeRefusal = (
  cause: unknown
): Extract<PasskeyChangeOutcome, { ok: false }> => {
  if (isUnauthenticatedRpcError(cause)) {
    throw cause;
  }

  rethrowUnclassifiedRpcError(cause);

  return { error: cause, ok: false };
};

/** The signed-in reader's passkeys for the site, oldest first. */
export const listMyPasskeys = async (
  tenantId: string,
  accessToken?: string
): Promise<MyPasskey[] | null> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return null;
  }

  try {
    const response = await apiClient.auth.listMyPasskeys(
      { tenant: { tenantId } },
      buildSessionHeaders(sid)
    );

    return response.passkeys.map(toMyPasskey);
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    if (isExpectedNullableRpcError(error)) {
      return null;
    }

    throw error;
  }
};

/**
 * Begin registering a passkey for the signed-in reader, confirmed as an email
 * change is. The options exclude the passkeys the reader holds already, and
 * the API refuses an account that holds as many as it may.
 */
export const beginMyPasskeyRegistration = async (
  tenantId: string,
  confirmation: AccountConfirmation,
  accessToken?: string
): Promise<PasskeyChangeOutcome<{ optionsJson: string }>> => {
  const sid = await resolveAccessToken(accessToken);

  try {
    const response = await apiClient.auth.beginPasskeyRegistration(
      { tenant: { tenantId }, ...confirmationFields(confirmation) },
      buildSessionHeaders(sid)
    );

    return { ok: true, optionsJson: response.creationOptionsJson };
  } catch (error) {
    return passkeyChangeRefusal(error);
  }
};

/**
 * Store the passkey the browser created over a ceremony
 * {@link beginMyPasskeyRegistration} began. It is stored unnamed: the reader
 * is asked for a name once it exists, so a prompt they close leaves nothing
 * half-named behind.
 */
export const finishMyPasskeyRegistration = async (
  tenantId: string,
  credentialJson: string,
  accessToken?: string
): Promise<PasskeyChangeOutcome<{ passkey: MyPasskey }>> => {
  const sid = await resolveAccessToken(accessToken);

  try {
    const response = await apiClient.auth.finishPasskeyRegistration(
      { credentialJson, name: "", tenant: { tenantId } },
      buildSessionHeaders(sid)
    );

    if (!response.passkey) {
      throw new Error("FinishPasskeyRegistration answered no passkey.");
    }

    return { ok: true, passkey: toMyPasskey(response.passkey) };
  } catch (error) {
    return passkeyChangeRefusal(error);
  }
};

/** Name one of the reader's passkeys; an empty name leaves it unnamed. */
export const renameMyPasskey = async (
  tenantId: string,
  id: string,
  name: string,
  accessToken?: string
): Promise<PasskeyChangeOutcome> => {
  const sid = await resolveAccessToken(accessToken);

  try {
    await apiClient.auth.renamePasskey(
      { id, name, tenant: { tenantId } },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    return passkeyChangeRefusal(error);
  }
};

/**
 * Remove one of the reader's passkeys, confirmed as an email change is. The
 * API refuses to take the last way in from an account without a password,
 * which comes back as the error for the form to word.
 */
export const deleteMyPasskey = async (
  tenantId: string,
  id: string,
  confirmation: AccountConfirmation,
  accessToken?: string
): Promise<PasskeyChangeOutcome> => {
  const sid = await resolveAccessToken(accessToken);

  try {
    await apiClient.auth.deletePasskey(
      { id, tenant: { tenantId }, ...confirmationFields(confirmation) },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    return passkeyChangeRefusal(error);
  }
};

/**
 * Begin the assertion that confirms a deletion or an email change in place of
 * a password, allowing the reader's own passkeys alone. The API refuses a
 * reader who holds none.
 */
export const beginMyPasskeyConfirmation = async (
  tenantId: string,
  accessToken?: string
): Promise<PasskeyChangeOutcome<{ optionsJson: string }>> => {
  const sid = await resolveAccessToken(accessToken);

  try {
    const response = await apiClient.auth.beginPasskeyConfirmation(
      { tenant: { tenantId } },
      buildSessionHeaders(sid)
    );

    return { ok: true, optionsJson: response.requestOptionsJson };
  } catch (error) {
    return passkeyChangeRefusal(error);
  }
};

/**
 * Why the API refused the address a reader typed: one on a disposable domain
 * the tenant has switched the list on for, or one the tenant listed itself. It
 * depends on the address alone, so unlike a registered address it is answered
 * for the form to say.
 */
export type EmailRefusal = "disposable_domain" | "refused";

/** Whether the API took a submission, and, when it did not, what it refused. */
export type EmailSubmissionOutcome =
  | { ok: true }
  | { ok: false; emailRefusal?: EmailRefusal };

/** The refusal of the address in `field`, if that is what the API refused. */
const emailRefusalOf = (
  cause: unknown,
  field: string
): EmailRefusal | undefined => {
  if (
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.emailDisposableDomain
    )
  ) {
    return "disposable_domain";
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.emailRefused
    )
  ) {
    return "refused";
  }

  return undefined;
};

/**
 * Why the API refused a password the account was being given: one shorter than
 * the minimum it holds every new password to, or one longer than bcrypt can
 * hash. The form words each so the reader knows what to change.
 */
export type PasswordRefusal = "too_long" | "too_short";

/** The refusal of the new password in `field`, if that is what the API refused. */
const passwordRefusalOf = (
  cause: unknown,
  field: string
): PasswordRefusal | undefined => {
  if (
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.passwordTooShort
    )
  ) {
    return "too_short";
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.passwordTooLong
    )
  ) {
    return "too_long";
  }

  return undefined;
};

/**
 * Why the API did not take a request a signed-out form sent: it held the
 * request off for coming too often (`rate-limited`), the request did not reach
 * it (`unavailable`), or it refused what was sent — the address, the link, the
 * password (`rejected`). Only `rejected` is something the reader fixes by
 * changing what they entered; the other two pass with waiting.
 */
export type AuthRequestRefusal = "rate-limited" | "rejected" | "unavailable";

/** Whether the API took a request a signed-out form sent, and why not. */
export type AuthRequestOutcome =
  | { ok: true }
  | { ok: false; refusal: AuthRequestRefusal };

/**
 * The refusal a failed signed-out request stands for. A failure no screen copy
 * describes is rethrown for the error boundary.
 */
const authRequestRefusal = (cause: unknown): AuthRequestRefusal => {
  rethrowUnclassifiedRpcError(cause);

  const disposition = rpcErrorDisposition(cause);

  return disposition === "rate-limited" || disposition === "unavailable"
    ? disposition
    : "rejected";
};

export type SignupOutcome =
  | { ok: true }
  /**
   * `emailRefusal` names the address, and `passwordRefusal` the password, when
   * that is what was `rejected`.
   */
  | {
      emailRefusal?: EmailRefusal;
      ok: false;
      passwordRefusal?: PasswordRefusal;
      refusal: AuthRequestRefusal;
    }
  /** The tenant has closed sign-up, whatever address was given. */
  | { ok: false; signUpClosed: true };

/**
 * Submit a sign-up and report whether the API took it.
 *
 * An address that already has an account is accepted like a free one, so a
 * stranger cannot learn from the answer which addresses are registered. `ok`
 * therefore means the request was accepted and the address was written to — not
 * that an account was created.
 */
export const signupPublic = async ({
  agreedPageVersionIds,
  birthDate,
  email,
  name,
  password,
  tenantId,
}: SignupInput): Promise<SignupOutcome> => {
  try {
    const response = await apiClient.auth.createUser(
      {
        agreedPageVersionIds,
        birthDate,
        email,
        name,
        password,
        tenant: { tenantId },
      },
      await buildClientAddressHeaders()
    );

    return response.accepted
      ? { ok: true }
      : { ok: false, refusal: "rejected" };
  } catch (error) {
    if (isSignUpClosedRpcError(error)) {
      return { ok: false, signUpClosed: true };
    }

    const refusal = authRequestRefusal(error);

    return refusal === "rejected"
      ? {
          emailRefusal: emailRefusalOf(error, "email"),
          ok: false,
          passwordRefusal: passwordRefusalOf(error, "password"),
          refusal,
        }
      : { ok: false, refusal };
  }
};

/**
 * Activates the account the link's token stands for, or `false` when the API
 * refused it. The RPC spends the token, so only the confirm screen's Action
 * calls it. A failure the reader cannot act on — the API unreachable, or a
 * failure no screen copy describes — reaches the error boundary, where
 * reloading offers the same link again.
 */
export const verifyPublicEmail = async (
  token: string,
  tenantId: string
): Promise<boolean> => {
  try {
    const response = await apiClient.auth.verifyUserEmail(
      {
        tenant: { tenantId },
        token,
      },
      await buildClientAddressHeaders()
    );

    return Boolean(response.verified);
  } catch (error) {
    if (!isRejectedRequestRpcError(error)) {
      throw error;
    }

    return false;
  }
};

/**
 * Ask for a fresh confirmation link for an address whose account was never
 * activated, and report whether the API took the request.
 *
 * An unverified account, a confirmed one, and an address with no account at all
 * are all accepted, so the answer says nothing about which addresses are
 * registered. `ok` therefore means the request was taken — not that anything
 * was mailed.
 */
export const requestPublicEmailVerification = async (
  email: string,
  tenantId: string
): Promise<AuthRequestOutcome> => {
  try {
    const response = await apiClient.auth.requestEmailVerification(
      { email, tenant: { tenantId } },
      await buildClientAddressHeaders()
    );

    return response.requested
      ? { ok: true }
      : { ok: false, refusal: "rejected" };
  } catch (error) {
    return { ok: false, refusal: authRequestRefusal(error) };
  }
};

export interface PublicEmailChangeConfirmResult {
  changed: boolean;
  confirmed: boolean;
  pendingConfirmationFor: string;
}

/**
 * Confirms the change the link's token stands for, or `null` when the API
 * refused it. The RPC spends the token, so only the confirm screen's Action
 * calls it. A failure the reader cannot act on — the API unreachable, or a
 * failure no screen copy describes — reaches the error boundary.
 */
export const confirmPublicEmailChange = async (
  token: string,
  tenantId: string
): Promise<PublicEmailChangeConfirmResult | null> => {
  try {
    const response = await apiClient.auth.confirmEmailChange(
      {
        tenant: { tenantId },
        token,
      },
      await buildClientAddressHeaders()
    );

    return {
      changed: Boolean(response.changed),
      confirmed: Boolean(response.confirmed),
      pendingConfirmationFor: response.pendingConfirmationFor,
    };
  } catch (error) {
    if (!isRejectedRequestRpcError(error)) {
      throw error;
    }

    return null;
  }
};

export const requestPublicPasswordReset = async (
  email: string,
  tenantId: string
): Promise<AuthRequestOutcome> => {
  try {
    const response = await apiClient.auth.requestPasswordReset(
      { email, tenant: { tenantId } },
      await buildClientAddressHeaders()
    );

    return response.requested
      ? { ok: true }
      : { ok: false, refusal: "rejected" };
  } catch (error) {
    return { ok: false, refusal: authRequestRefusal(error) };
  }
};

/**
 * Whether the API took a password reset, and why not. `passwordRefusal` names
 * the new password when that is what was `rejected`.
 */
export type PasswordResetOutcome =
  | { ok: true }
  | {
      ok: false;
      passwordRefusal?: PasswordRefusal;
      refusal: AuthRequestRefusal;
    };

export const confirmPublicPasswordReset = async (
  token: string,
  newPassword: string,
  tenantId: string
): Promise<PasswordResetOutcome> => {
  try {
    const response = await apiClient.auth.confirmPasswordReset(
      {
        newPassword,
        token,
        tenant: { tenantId },
      },
      await buildClientAddressHeaders()
    );

    return response.confirmed
      ? { ok: true }
      : { ok: false, refusal: "rejected" };
  } catch (error) {
    const refusal = authRequestRefusal(error);

    return refusal === "rejected"
      ? {
          ok: false,
          passwordRefusal: passwordRefusalOf(error, "new_password"),
          refusal,
        }
      : { ok: false, refusal };
  }
};

/**
 * Whether the API refused the password in `field`, which a reader confirms a
 * change to their account with, as not the account's.
 */
const isWrongPasswordError = (cause: unknown, field: string): boolean =>
  rpcErrorDisposition(cause) === "invalid-argument" &&
  rpcErrorHasFieldViolation(cause, field);

/**
 * What became of a password change: the session that replaces the one it
 * ended, or a refusal, with `passwordRefusal` naming the new password when
 * that is what the API refused, and `wrongPassword` set when it was the
 * current one.
 */
export type PasswordChangeOutcome =
  | { ok: true; session: PublicSession }
  | { ok: false; passwordRefusal?: PasswordRefusal; wrongPassword?: true };

/**
 * Change the signed-in reader's password and hand back the session that
 * replaces the one the change ended.
 *
 * The write bumps `credentials_version`, so the token this request carried dies
 * with every other token the account holds. The API mints a replacement in the
 * same transaction; returning it is what lets the caller re-seal the cookie and
 * keep the browser that made the change signed in.
 *
 * A wrong current password is `invalid_argument` rather than `unauthenticated`,
 * so it comes back as a refusal for the form to word. A rejected session still
 * throws, because that one is not a typo.
 */
export const changePublicPassword = async (
  tenantId: string,
  currentPassword: string,
  newPassword: string,
  accessToken?: string
): Promise<PasswordChangeOutcome> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return { ok: false };
  }

  try {
    const response = await apiClient.auth.changePassword(
      {
        currentPassword,
        newPassword,
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    const { token, expiresAt } = response.accessToken ?? {};

    if (!token || !expiresAt) {
      return { ok: false };
    }

    return {
      ok: true,
      session: { accessToken: token, expiresAt: new Date(expiresAt) },
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    if (isWrongPasswordError(error, "current_password")) {
      return { ok: false, wrongPassword: true };
    }

    return {
      ok: false,
      passwordRefusal: passwordRefusalOf(error, "new_password"),
    };
  }
};

export const logoutPublic = async (
  accessToken: string,
  tenantId: string
): Promise<void> => {
  if (!accessToken.trim()) {
    return;
  }

  try {
    await apiClient.auth.logout(
      {
        tenant: { tenantId },
      },
      buildSessionHeaders(accessToken)
    );
  } catch {
    // The cookie is cleared either way: an expired session and an unreachable
    // API both leave the caller with nothing worth keeping.
  }
};

export const getPublicCurrentUser = async (
  tenantId: string
): Promise<PublicCurrentUser | null> => {
  const sid = await resolveAccessToken();

  if (!sid) {
    return null;
  }

  try {
    const response = await apiClient.auth.getMe(
      {
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    const { user } = response;

    if (!user) {
      return null;
    }

    return {
      name: user.name,
      publicId: user.publicId,
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    if (isExpectedNullableRpcError(error)) {
      return null;
    }

    throw error;
  }
};

/**
 * How the signed-in reader confirms a change to their own account: with its
 * password or, for an account without one, with a fresh sign-in to a linked
 * provider or an assertion made with one of its passkeys over a challenge
 * {@link beginMyPasskeyConfirmation} issued.
 */
export type AccountConfirmation =
  | { password: string }
  | { idToken: string; nonce: string; provider: SignInProvider }
  | { passkeyCredential: string };

/**
 * The confirmation fields other than the password that `RequestEmailChange`,
 * `DeleteMe`, `DisableMfa`, `BeginPasskeyRegistration`, and `DeletePasskey`
 * all take.
 */
export const freshConfirmationFields = (
  confirmation: Exclude<AccountConfirmation, { password: string }>
) =>
  "passkeyCredential" in confirmation
    ? { passkeyCredentialJson: confirmation.passkeyCredential }
    : {
        idToken: confirmation.idToken,
        nonce: confirmation.nonce,
        provider: IDENTITY_PROVIDERS[confirmation.provider],
      };

/**
 * Every confirmation field of the RPCs that name the password `password`:
 * `BeginPasskeyRegistration` and `DeletePasskey`.
 */
const confirmationFields = (confirmation: AccountConfirmation) =>
  "password" in confirmation
    ? { password: confirmation.password }
    : freshConfirmationFields(confirmation);

/**
 * Whether the API took an email change, and, when it did not, whether it
 * refused the new address or the password confirming the change.
 */
export type EmailChangeOutcome =
  | { ok: true }
  | { ok: false; emailRefusal?: EmailRefusal; wrongPassword?: true };

export const requestPublicEmailChange = async (
  tenantId: string,
  currentEmail: string,
  newEmail: string,
  confirmation: AccountConfirmation,
  accessToken?: string
): Promise<EmailChangeOutcome> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return { ok: false };
  }

  try {
    const response = await apiClient.auth.requestEmailChange(
      {
        currentEmail,
        newEmail,
        tenant: { tenantId },
        ...("password" in confirmation
          ? { currentPassword: confirmation.password }
          : freshConfirmationFields(confirmation)),
      },
      buildSessionHeaders(sid)
    );

    return response.requested ? { ok: true } : { ok: false };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    if (isWrongPasswordError(error, "current_password")) {
      return { ok: false, wrongPassword: true };
    }

    return { emailRefusal: emailRefusalOf(error, "new_email"), ok: false };
  }
};

/**
 * The retry below only covers "the session we just wrote is not visible to this
 * read yet", which the server reports as a missing / not-permitted record. An
 * `unauthenticated` session is a decision, not a race, so it is excluded even
 * though `isExpectedNullableRpcError` accepts it.
 */
const isStaleSessionReadError = (cause: unknown): boolean =>
  isExpectedNullableRpcError(cause) && !isUnauthenticatedRpcError(cause);

/**
 * `p-retry` defaults to `minTimeout: 1000`, which would put up to a second onto
 * a request-path read. The wait only has to outlast the replication of a write
 * that already completed, so 100ms is used instead.
 */
const GET_ME_RETRY_MIN_TIMEOUT_MS = 100;

type RawMe = Pick<
  User,
  | "birthDate"
  | "email"
  | "iconImageVariants"
  | "iconPresetId"
  | "name"
  | "publicId"
  | "role"
>;

/** The account as the profile screens read it. */
const toMeInfo = (user: RawMe): MeInfo => ({
  birthDate: user.birthDate,
  email: user.email,
  icon: toAccountIcon(user.iconImageVariants),
  iconPresetId: user.iconPresetId || null,
  name: user.name,
  publicId: user.publicId,
  role: user.role,
});

export const getMe = async (
  tenantId: string,
  accessToken?: string
): Promise<MeInfo | null> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return null;
  }

  try {
    return await pRetry(
      async () => {
        try {
          const response = await apiClient.auth.getMe(
            {
              tenant: { tenantId },
            },
            buildSessionHeaders(sid)
          );

          return response.user ? toMeInfo(response.user) : null;
        } catch (error) {
          if (isStaleSessionReadError(error)) {
            throw error;
          }

          throw new AbortError(error instanceof Error ? error : String(error));
        }
      },
      { minTimeout: GET_ME_RETRY_MIN_TIMEOUT_MS, retries: 1 }
    );
  } catch (error) {
    if (isStaleSessionReadError(error)) {
      return null;
    }

    throw error;
  }
};

/**
 * Tag the private account read carries, so `updateTag` in the Server Actions
 * that change the name or the icon refreshes the site header with them. The
 * mobile app changes both without this storefront, so the read also declares
 * `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const accountCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:account`;

const readMyAccount = async (
  tenantId: string,
  sessionId: string
): Promise<{ me: MeInfo | null; unexpected: boolean }> => {
  "use cache: private";
  cacheTag(accountCacheTag(tenantId));
  applyOutsideChangeCacheLife();

  if (!sessionId) {
    return { me: null, unexpected: false };
  }

  try {
    const response = await apiClient.auth.getMe(
      { tenant: { tenantId } },
      buildSessionHeaders(sessionId)
    );

    return {
      me: response.user ? toMeInfo(response.user) : null,
      unexpected: false,
    };
  } catch (error) {
    dropFailedCacheEntry();

    return { me: null, unexpected: !isExpectedNullableRpcError(error) };
  }
};

/**
 * The signed-in reader's account as the site header shows it, or `null` for a
 * browser with no session or one the API turns away.
 *
 * Read through the private cache, so the header's several parts share one
 * `GetMe` and an Action that changes the account refreshes it with
 * {@link accountCacheTag}.
 */
export const getMyAccount = async (
  tenantId: string
): Promise<MeInfo | null> => {
  const { me, unexpected } = await readMyAccount(
    tenantId,
    await resolveAccessToken()
  );

  if (unexpected) {
    throw new Error("The account could not be read.");
  }

  return me;
};

/**
 * Whether the API turns the session away: `accessToken`, or the one the cookie
 * carries when it is omitted. A browser holding no session has nothing to turn
 * away.
 *
 * For a caller that has just seen `unauthenticated` from an RPC that also
 * authenticates something else — a fresh sign-in, say — or that has ended an
 * account's sessions without knowing whose session this browser holds.
 */
export const isSessionRejected = async (
  tenantId: string,
  accessToken?: string
): Promise<boolean> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return false;
  }

  try {
    await getMe(tenantId, sid);

    return false;
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return true;
    }

    throw error;
  }
};

export const updateMe = async (
  tenantId: string,
  { birthDate, name }: ProfileUpdate,
  accessToken?: string
): Promise<MeInfo | null> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return null;
  }

  try {
    const response = await apiClient.auth.updateMe(
      {
        birthDate,
        name,
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    return response.user ? toMeInfo(response.user) : null;
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    if (isRejectedRequestRpcError(error)) {
      return null;
    }

    throw error;
  }
};

/** An image the reader picked for their icon. */
export interface IconUpload {
  contentType: string;
  data: Uint8Array;
}

/**
 * What became of an icon change. `image` is an upload the API would not make
 * an icon of, `storage-not-configured` an install with no object store saved
 * yet, which the reader can do nothing about, and `not-allowed` a change the
 * tenant's reader icon policy stopped allowing after the screen was drawn;
 * every other refusal keeps its disposition so it is worded the way the shared
 * RPC copy words it.
 *
 * A session the API turns away, and a reader who owes an agreement to the
 * tenant's terms, are thrown rather than answered here: the caller sends both
 * to another screen through `withPublicSessionReauth`.
 */
export type IconChangeOutcome =
  | { me: MeInfo | null; ok: true }
  | {
      ok: false;
      refusal:
        | "image"
        | "not-allowed"
        | "storage-not-configured"
        | Exclude<RpcErrorDisposition, "unauthenticated">;
    };

const iconChangeRefusal = (
  cause: unknown
): Extract<IconChangeOutcome, { ok: false }> => {
  rethrowUnclassifiedRpcError(cause);

  const refusal = rpcErrorDisposition(cause);

  if (
    refusal === "unauthenticated" ||
    isLegalPageAgreementRequiredRpcError(cause)
  ) {
    throw cause;
  }

  if (
    rpcErrorHasFieldViolation(cause, "icon_data") ||
    rpcErrorHasFieldViolation(cause, "icon_crop")
  ) {
    return { ok: false, refusal: "image" };
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.storageNotConfigured)) {
    return { ok: false, refusal: "storage-not-configured" };
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.readerIconNotAllowed)) {
    return { ok: false, refusal: "not-allowed" };
  }

  return { ok: false, refusal };
};

/**
 * Set the signed-in reader's icon, replacing the one they had. The API cuts
 * the square from the centre of the upload.
 */
export const uploadMyIcon = async (
  tenantId: string,
  { contentType, data }: IconUpload,
  accessToken: string
): Promise<IconChangeOutcome> => {
  try {
    const response = await apiClient.auth.uploadMyIcon(
      { iconContentType: contentType, iconData: data, tenant: { tenantId } },
      buildSessionHeaders(accessToken)
    );

    return { me: response.user ? toMeInfo(response.user) : null, ok: true };
  } catch (error) {
    return iconChangeRefusal(error);
  }
};

/** Show one of the tenant's presets as the signed-in reader's icon. */
export const selectMyIcon = async (
  tenantId: string,
  presetId: string,
  accessToken: string
): Promise<IconChangeOutcome> => {
  try {
    const response = await apiClient.auth.selectMyIcon(
      { presetId, tenant: { tenantId } },
      buildSessionHeaders(accessToken)
    );

    return { me: response.user ? toMeInfo(response.user) : null, ok: true };
  } catch (error) {
    return iconChangeRefusal(error);
  }
};

/** Leave the signed-in reader's account with no icon. */
export const deleteMyIcon = async (
  tenantId: string,
  accessToken: string
): Promise<IconChangeOutcome> => {
  try {
    const response = await apiClient.auth.deleteMyIcon(
      { tenant: { tenantId } },
      buildSessionHeaders(accessToken)
    );

    return { me: response.user ? toMeInfo(response.user) : null, ok: true };
  } catch (error) {
    return iconChangeRefusal(error);
  }
};

/**
 * What became of an account deletion. `last_tenant_admin` is the tenant's last
 * active tenant admin, whom the API keeps so someone can still sign in to the
 * console; `wrong_password` is a confirming password that is not the
 * account's; every other refusal is `failed`.
 */
export type DeleteMeOutcome =
  | "deleted"
  | "failed"
  | "last_tenant_admin"
  | "wrong_password";

export const deleteMe = async (
  tenantId: string,
  confirmation: AccountConfirmation,
  accessToken?: string
): Promise<DeleteMeOutcome> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return "failed";
  }

  try {
    await apiClient.auth.deleteMe(
      {
        tenant: { tenantId },
        ...("password" in confirmation
          ? { password: confirmation.password }
          : freshConfirmationFields(confirmation)),
      },
      buildSessionHeaders(sid)
    );

    return "deleted";
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    if (
      rpcErrorDisposition(error) === "precondition" &&
      rpcErrorHasReason(error, RPC_ERROR_REASON.lastTenantAdmin)
    ) {
      return "last_tenant_admin";
    }

    if (isWrongPasswordError(error, "password")) {
      return "wrong_password";
    }

    return "failed";
  }
};

export const getNotificationSettings = async (
  tenantId: string,
  accessToken?: string
): Promise<NotificationPreferenceCells | null> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return null;
  }

  try {
    const response = await apiClient.auth.getNotificationSettings(
      {
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    return toNotificationPreferenceCells(response.preferences);
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    if (isExpectedNullableRpcError(error)) {
      return null;
    }

    throw error;
  }
};

/**
 * Sends every cell, so what the reader saves is the grid they saw: a cell left
 * out of the request would keep its stored value instead. Naming the email
 * cells is also what tells the server to ignore `email_notifications_enabled`,
 * the one switch of a client without the email column.
 */
export const updateNotificationSettings = async (
  tenantId: string,
  preferences: NotificationPreferenceCells,
  accessToken?: string
): Promise<NotificationPreferenceCells | null> => {
  const sid = await resolveAccessToken(accessToken);

  if (!sid) {
    return null;
  }

  try {
    const response = await apiClient.auth.updateNotificationSettings(
      {
        ...preferences,
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    return toNotificationPreferenceCells(response.preferences);
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    if (isRejectedRequestRpcError(error)) {
      return null;
    }

    throw error;
  }
};
