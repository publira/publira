import { MfaChallengeKind, MfaMethod } from "@publira/api-client/admin/auth";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import type { RpcErrorMessageOverrides } from "@publira/api-client/error-messages";
import {
  isExpectedNullableRpcError,
  isMissingResourceRpcError,
  isRejectedRequestRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { parseInstant } from "@publira/utils";
import type { CachedRead } from "@publira/utils/cached-read";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { toLoginDevice } from "@publira/web-session";
import type { LoginDevice } from "@publira/web-session";
import { cacheLife, cacheTag } from "next/cache";

import {
  apiClient,
  withClientAddressHeaders,
  withSessionHeaders,
} from "./api-client";
import { ADMIN_SESSION_CACHE_TAG } from "./auth-shared";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import type { MfaChallengeKindName, MfaMethodName } from "./mfa-challenge";
import { passwordRefusalMessage } from "./password-refusal";
import { getAccessToken } from "./session";

export { ADMIN_SESSION_COOKIE_NAME, sanitizeRedirectPath } from "./auth-shared";

/**
 * What a correct password earned.
 *
 * `"session"` is the whole login. `"challenge"` is the half of it a password
 * can settle on its own: the account owes a second factor, and the console
 * holds a short-lived challenge token until it is presented.
 *
 * Both carry the login device the right password was issued, for the next
 * password sign-in from this browser to present, or `null` from a server that
 * issues none.
 */
export type AdminLoginResult =
  | {
      ok: true;
      kind: "session";
      accessToken: string;
      device: LoginDevice | null;
      expiresAt: Temporal.Instant;
    }
  | {
      ok: true;
      kind: "challenge";
      challengeKind: MfaChallengeKindName;
      challengeToken: string;
      device: LoginDevice | null;
      expiresAt: Temporal.Instant;
      methods: MfaMethodName[];
    }
  | {
      ok: false;
      message: string;
    };

export interface AdminCurrentUser {
  name: string;
  publicId: string;
  role: string;
}

/**
 * The signed-in operator, or why they could not be read.
 *
 * `requiresSignIn` separates a session the API rejected from a `GetMe` that
 * answered nothing useful: only the first is a reason to send the operator
 * through login again.
 */
export type GetAdminCurrentUserResult =
  | { ok: true; user: AdminCurrentUser }
  | { ok: false; requiresSignIn: boolean };

export interface TenantAdminInvitationState {
  accountExists: boolean;
  email: string;
  expiresAt: string;
  /** The console role accepting the invitation grants. */
  role: string;
  status: string;
}

export type AcceptTenantAdminInvitationResult =
  | {
      ok: true;
      accountCreated: boolean;
      accepted: boolean;
    }
  | {
      ok: false;
      message: string;
    };

export type AdminPasswordResetRequestResult =
  | {
      ok: true;
      requested: boolean;
    }
  | {
      ok: false;
      message: string;
    };

export type AdminPasswordResetConfirmResult =
  | {
      ok: true;
      confirmed: boolean;
    }
  | {
      ok: false;
      message: string;
      /** `password` is a new password the API refused for its length. */
      reason: "expired" | "invalid" | "password" | "system";
    };

export type AdminEmailChangeRequestResult =
  | {
      ok: true;
      requested: boolean;
    }
  | {
      ok: false;
      message: string;
    };

export type AdminPasswordChangeResult =
  | {
      ok: true;
      accessToken: string;
      expiresAt: Temporal.Instant;
    }
  | {
      ok: false;
      /** What the API said about one of the two passwords, for that field. */
      fieldErrors?: { currentPassword?: string; newPassword?: string };
      message: string;
    };

export interface AdminEmailChangeConfirmResult {
  confirmed: boolean;
  changed: boolean;
  pendingConfirmationFor: string;
}

/**
 * How much a tenant role may do, ranked the way the API ranks it: a
 * tenant_admin covers a tenant_editor, who covers a tenant_auditor. Any other
 * string ranks below all three.
 */
const tenantRoleRank = (role: string | null | undefined): number => {
  switch (role?.trim().toLowerCase()) {
    case "admin":
    case "tenant_admin": {
      return 3;
    }

    case "tenant_editor": {
      return 2;
    }

    case "tenant_auditor": {
      return 1;
    }

    default: {
      return 0;
    }
  }
};

/**
 * Whether the role may administer the tenant: its members, its settings, its
 * integrations, its readers, and its money. The API places every RPC behind
 * these at `tenant_admin`.
 */
export const isTenantAdminRole = (role: string | null | undefined): boolean =>
  tenantRoleRank(role) >= 3;

/**
 * Whether the role may write the catalogue, the pages, and the announcements,
 * and moderate comments: a tenant_editor or a tenant_admin. A tenant_auditor
 * reads the same screens and writes none of them, so a control behind which
 * the API places a `tenant_editor` write is shown only when this holds.
 */
export const isTenantEditorRole = (role: string | null | undefined): boolean =>
  tenantRoleRank(role) >= 2;

const toErrorMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.passwordSignInDisabled)) {
    return t("admin.auth.errors.password_sign_in_off");
  }

  return rpcErrorMessage(cause, t("admin.auth.login_processing_failed"), {
    // The server answers a wrong email or password with `unauthenticated`;
    // never say which of the two was wrong.
    locale,
    overrides: {
      unauthenticated: t("admin.auth.errors.login_failed"),
    },
  });
};

const genericEmailChangeRequestErrorMessage = async (
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return t("admin.settings.email_change.failed");
};

/**
 * The challenge kind as the console names it, or `null` for a kind this build
 * has no screen for — which is a login it cannot finish, not one to wave
 * through on the password alone.
 */
const toChallengeKindName = (
  kind: MfaChallengeKind
): MfaChallengeKindName | null => {
  if (kind === MfaChallengeKind.VERIFY) {
    return "verify";
  }

  if (kind === MfaChallengeKind.ENROLL) {
    return "enroll";
  }

  return null;
};

/**
 * The factors a challenge can be answered with, as the console names them. A
 * method this build has no screen for is left out rather than refused: the
 * recovery codes still answer the challenge on the code form.
 */
const toMethodNames = (methods: readonly MfaMethod[]): MfaMethodName[] =>
  methods.flatMap((method): MfaMethodName[] => {
    if (method === MfaMethod.TOTP) {
      return ["totp"];
    }

    if (method === MfaMethod.PASSKEY) {
      return ["passkey"];
    }

    return [];
  });

/**
 * Sign in with a password. `deviceToken` is the login device token this
 * browser holds, empty when it holds none.
 */
export const loginAdmin = async (
  email: string,
  password: string,
  tenantId: string,
  locale: Locale,
  deviceToken: string
): Promise<AdminLoginResult> => {
  const t = await getMessagesFor(locale);

  const processingFailed = {
    message: t("admin.auth.login_processing_failed"),
    ok: false,
  } as const;

  try {
    const response = await apiClient.auth.login(
      {
        deviceToken,
        email,
        password,
        tenant: { tenantId },
      },
      await withClientAddressHeaders()
    );

    const challenge = response.mfaChallenge;
    const device = toLoginDevice(response.device);

    if (challenge) {
      const challengeKind = toChallengeKindName(challenge.kind);
      const challengeToken = challenge.token.trim();
      const challengeExpiresAt = parseInstant(challenge.expiresAt);

      if (!(challengeKind && challengeToken && challengeExpiresAt)) {
        return processingFailed;
      }

      return {
        challengeKind,
        challengeToken,
        device,
        expiresAt: challengeExpiresAt,
        kind: "challenge",
        methods: toMethodNames(challenge.methods),
        ok: true,
      };
    }

    const accessToken = response.accessToken?.token?.trim() ?? "";
    const expiresAt = parseInstant(response.accessToken?.expiresAt ?? "");

    if (!(accessToken && expiresAt)) {
      return processingFailed;
    }

    return {
      accessToken,
      device,
      expiresAt,
      kind: "session",
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: await toErrorMessage(error, locale),
      ok: false,
    };
  }
};

export const logoutAdmin = async (
  accessToken: string,
  tenantId: string
): Promise<void> => {
  if (!accessToken.trim()) {
    return;
  }

  await apiClient.auth.logout(
    { tenant: { tenantId } },
    withSessionHeaders(accessToken)
  );
};

/**
 * `GetMe` for one session.
 *
 * Every console route awaits it — the chrome names the operator, and
 * `verifyAdminSession` gates each page on it — so its `stale` is how long a
 * browser keeps a route before asking again whether the session still stands.
 * Five minutes is the shortest that still lets the routes keep their
 * prefetched App Shell.
 */
const getAdminCurrentUserForSession = async (
  tenantId: string,
  token: string
): Promise<CachedRead<GetAdminCurrentUserResult>> => {
  "use cache: private";
  cacheLife({ stale: 300 });
  cacheTag(ADMIN_SESSION_CACHE_TAG);

  if (!token) {
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: true };
  }

  try {
    const response = await apiClient.auth.getMe(
      {
        tenant: { tenantId },
      },
      withSessionHeaders(token)
    );

    const publicId = response.user?.publicId?.trim() ?? "";

    if (!publicId) {
      dropFailedCacheEntry();

      return { ok: false, requiresSignIn: false };
    }

    return {
      ok: true,
      user: {
        publicId,
        name: response.user?.name?.trim() ?? "",
        role: response.user?.role?.trim() ?? "",
      },
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      dropFailedCacheEntry();

      return { ok: false, requiresSignIn: true };
    }

    if (isExpectedNullableRpcError(error)) {
      return { ok: false, requiresSignIn: false };
    }

    // Anything else — an unreachable API included — is the console's error
    // screen, thrown by the caller. Only the verdict crosses the cache
    // boundary, so the cause is logged here, where the error is still whole.
    console.warn("[web-admin] getAdminCurrentUser failed", error);
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: false, unexpected: true };
  }
};

/**
 * The signed-in operator, or why there is none. A failure that is neither a
 * rejected session nor an operator this tenant does not show reaches the error
 * boundary.
 */
export const getAdminCurrentUser = async (
  tenantId: string
): Promise<GetAdminCurrentUserResult> => {
  const { unexpected, ...result } = await getAdminCurrentUserForSession(
    tenantId,
    await getAccessToken()
  );

  if (unexpected) {
    throw new Error("The signed-in operator could not be read.");
  }

  return result;
};

export const isAdminSessionValid = async (
  tenantId: string
): Promise<boolean> => {
  const result = await getAdminCurrentUser(tenantId);

  return result.ok;
};

/**
 * The tag {@link getTenantAdminInvitationState} carries, which accepting an
 * invitation clears.
 */
export const tenantAdminInvitationCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "admin-invitation");

/**
 * What the cached invitation read hands its exported caller: the invitation,
 * and whether its failure is one no screen copy describes. A `"use cache"`
 * scope must not throw — the fill would fail the whole request — so the scope
 * classifies the failure and the caller, outside it, throws the unexpected one.
 */
interface CachedTenantAdminInvitationState {
  invitation: TenantAdminInvitationState | null;
  unexpected: boolean;
}

/**
 * The token is the invitee's credential, so the answer is about whoever holds
 * the link and is cached for that browser alone. Called uncached, the read
 * reached the transport's `Date.now()` in the prerender Cache Components
 * spawns from the request, which refuses it; in a `"use cache: private"` scope
 * that prerender finds the answer already filled in, and with `stale` under 30
 * seconds it leaves the answer out rather than keeping it for a prefetch, so an
 * invitation accepted, cancelled, or expired since is read again on the next
 * visit.
 */
const getTenantAdminInvitationStateForToken = async (
  tenantId: string,
  token: string
): Promise<CachedTenantAdminInvitationState> => {
  "use cache: private";
  cacheLife({ stale: 0 });
  cacheTag(tenantAdminInvitationCacheTag(tenantId));

  try {
    const response = await apiClient.auth.getTenantAdminInvitationState({
      tenant: { tenantId },
      token,
    });

    return {
      invitation: {
        accountExists: response.accountExists,
        email: response.email,
        expiresAt: response.expiresAt,
        role: response.role,
        status: response.status,
      },
      unexpected: false,
    };
  } catch (error) {
    // No session header is sent here — the invitation link is followed while
    // logged out. `unauthenticated` would therefore mean the auth wiring or the
    // API contract broke, not that the invitation is unknown, so it must not be
    // flattened into "no such invitation".
    if (isMissingResourceRpcError(error)) {
      return { invitation: null, unexpected: false };
    }

    dropFailedCacheEntry();

    return { invitation: null, unexpected: true };
  }
};

/**
 * The invitation the link's token stands for, or `null` when there is none. A
 * failure no screen copy describes reaches the error boundary.
 */
export const getTenantAdminInvitationState = async (
  tenantId: string,
  token: string
): Promise<TenantAdminInvitationState | null> => {
  const normalizedToken = token.trim();

  if (!tenantId.trim() || !normalizedToken) {
    return null;
  }

  const { invitation, unexpected } =
    await getTenantAdminInvitationStateForToken(tenantId, normalizedToken);

  if (unexpected) {
    throw new Error("The invitation could not be read.");
  }

  return invitation;
};

export const acceptTenantAdminInvitation = async (
  tenantId: string,
  token: string,
  locale: Locale,
  name?: string,
  password?: string
): Promise<AcceptTenantAdminInvitationResult> => {
  const t = await getMessagesFor(locale);
  const normalizedToken = token.trim();

  if (!tenantId.trim() || !normalizedToken) {
    return {
      message: t("admin.auth.accept_invite.validation.invalid_token"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.auth.acceptTenantAdminInvitation({
      name: name?.trim() ?? "",
      password: password ?? "",
      tenant: { tenantId },
      token: normalizedToken,
    });

    return {
      accepted: response.accepted,
      accountCreated: response.accountCreated,
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.passwordSignInDisabled)) {
      return {
        message: t("admin.auth.errors.password_sign_in_off"),
        ok: false,
      };
    }

    const overrides: RpcErrorMessageOverrides = {
      "not-found": t("admin.auth.accept_invite.errors.not_found"),
      precondition: rpcErrorHasReason(
        error,
        RPC_ERROR_REASON.invitationCanceled
      )
        ? t("admin.auth.accept_invite.errors.canceled")
        : t("admin.auth.accept_invite.errors.expired_action"),
    };

    const passwordRefusal = await passwordRefusalMessage(
      error,
      "password",
      locale
    );

    if (passwordRefusal) {
      overrides["invalid-argument"] = passwordRefusal;
    }

    return {
      message: rpcErrorMessage(error, t("admin.auth.accept_invite_failed"), {
        locale,
        overrides,
      }),
      ok: false,
    };
  }
};

export const requestAdminPasswordReset = async (
  tenantId: string,
  email: string,
  locale: Locale
): Promise<AdminPasswordResetRequestResult> => {
  const t = await getMessagesFor(locale);
  const normalizedEmail = email.trim();

  if (!tenantId.trim() || !normalizedEmail) {
    return {
      message: t("admin.auth.fields.validation.email_required"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.auth.requestPasswordReset(
      { email: normalizedEmail, tenant: { tenantId } },
      await withClientAddressHeaders()
    );

    return {
      ok: true,
      requested: response.requested,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("admin.auth.reset_request_failed"), {
        locale,
        overrides: {
          // Email is the only field this call takes.
          "invalid-argument": t(
            "admin.auth.errors.reset_request_invalid_email"
          ),
        },
      }),
      ok: false,
    };
  }
};

export const confirmAdminPasswordReset = async (
  tenantId: string,
  token: string,
  newPassword: string,
  locale: Locale
): Promise<AdminPasswordResetConfirmResult> => {
  const normalizedToken = token.trim();
  const t = await getMessagesFor(locale);

  if (!tenantId.trim() || !normalizedToken) {
    return {
      message: t("admin.auth.validation.reset_link_invalid"),
      ok: false,
      reason: "invalid",
    };
  }

  if (!newPassword.trim()) {
    return {
      message: t("admin.auth.validation.new_password_required"),
      ok: false,
      reason: "system",
    };
  }

  try {
    const response = await apiClient.auth.confirmPasswordReset(
      {
        newPassword,
        tenant: { tenantId },
        token: normalizedToken,
      },
      await withClientAddressHeaders()
    );

    return {
      confirmed: response.confirmed,
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    const disposition = rpcErrorDisposition(error);

    // Checked before the link: the API refuses the password before it reads
    // the link, and leaves the link unspent for a second try.
    const passwordRefusal = await passwordRefusalMessage(
      error,
      "new_password",
      locale
    );

    if (passwordRefusal) {
      return { message: passwordRefusal, ok: false, reason: "password" };
    }

    if (disposition === "precondition") {
      return {
        message: t("admin.auth.errors.reset_link_expired"),
        ok: false,
        reason: "expired",
      };
    }

    // An unknown token and a malformed one both mean "start over".
    if (disposition === "not-found" || disposition === "invalid-argument") {
      return {
        message: t("admin.auth.validation.reset_link_invalid"),
        ok: false,
        reason: "invalid",
      };
    }

    return {
      message: t("admin.auth.reset_confirm_failed"),
      ok: false,
      reason: "system",
    };
  }
};

/**
 * What the email change form says about an `invalid_argument` answer. A wrong
 * password and a new address the tenant refuses each get their own sentence,
 * so the operator knows whether to retype the password or pick another
 * address; anything else keeps the shared wording.
 */
const emailChangeInvalidArgumentMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "current_password")) {
    return t("admin.settings.email_change.errors.password_incorrect");
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      "new_email",
      RPC_FIELD_VIOLATION_REASON.emailDisposableDomain
    )
  ) {
    return t("admin.settings.email_change.errors.email_disposable_domain");
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      "new_email",
      RPC_FIELD_VIOLATION_REASON.emailRefused
    )
  ) {
    return t("admin.settings.email_change.errors.email_refused");
  }

  return t("errors.validation");
};

export const requestAdminEmailChange = async (
  tenantId: string,
  currentEmail: string,
  newEmail: string,
  currentPassword: string,
  locale: Locale
): Promise<AdminEmailChangeRequestResult> => {
  const t = await getMessagesFor(locale);
  const normalizedCurrentEmail = currentEmail.trim();
  const normalizedNewEmail = newEmail.trim();

  const sessionId = await getAccessToken();

  if (
    !tenantId.trim() ||
    !sessionId.trim() ||
    !normalizedCurrentEmail ||
    !normalizedNewEmail ||
    !currentPassword
  ) {
    return {
      message: t("admin.settings.email_change.validation.all_fields_required"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.auth.requestEmailChange(
      {
        currentPassword,
        currentEmail: normalizedCurrentEmail,
        newEmail: normalizedNewEmail,
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ok: true,
      requested: response.requested,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        await genericEmailChangeRequestErrorMessage(locale),
        {
          locale,
          overrides: {
            conflict: t("admin.settings.email_change.errors.email_taken"),
            "invalid-argument": await emailChangeInvalidArgumentMessage(
              error,
              locale
            ),
          },
        }
      ),
      ok: false,
    };
  }
};

/**
 * Which of the two passwords the API refused, and why. The new password sent
 * back as the current one is refused with an empty reason, so a refusal of
 * `new_password` that names no length is that one.
 */
const passwordChangeFieldErrors = async (
  cause: unknown,
  locale: Locale
): Promise<{ currentPassword?: string; newPassword?: string } | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "current_password")) {
    return {
      currentPassword: t(
        "admin.settings.password_change.errors.password_incorrect"
      ),
    };
  }

  if (rpcErrorHasFieldViolation(cause, "new_password")) {
    return {
      newPassword:
        (await passwordRefusalMessage(cause, "new_password", locale)) ??
        t("admin.settings.password_change.validation.password_unchanged"),
    };
  }

  return undefined;
};

/**
 * Change the signed-in member's password, and answer the session that replaces
 * the one the change ended. The caller has to store it: the token this request
 * carried is refused from then on.
 */
export const changeAdminPassword = async (
  tenantId: string,
  currentPassword: string,
  newPassword: string,
  locale: Locale
): Promise<AdminPasswordChangeResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const failed = {
    message: t("admin.settings.password_change.failed"),
    ok: false,
  } as const;

  try {
    const response = await apiClient.auth.changePassword(
      {
        currentPassword,
        newPassword,
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    const accessToken = response.accessToken?.token?.trim() ?? "";
    const expiresAt = parseInstant(response.accessToken?.expiresAt ?? "");

    return accessToken && expiresAt
      ? { accessToken, expiresAt, ok: true }
      : failed;
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      fieldErrors: await passwordChangeFieldErrors(error, locale),
      message: rpcErrorMessage(error, failed.message, { locale }),
      ok: false,
    };
  }
};

export const confirmAdminEmailChange = async (
  tenantId: string,
  token: string
): Promise<AdminEmailChangeConfirmResult | null> => {
  const normalizedToken = token.trim();

  if (!tenantId.trim() || !normalizedToken) {
    return null;
  }

  try {
    const response = await apiClient.auth.confirmEmailChange(
      {
        tenant: { tenantId },
        token: normalizedToken,
      },
      await withClientAddressHeaders()
    );

    return {
      changed: response.changed,
      confirmed: response.confirmed,
      pendingConfirmationFor: response.pendingConfirmationFor,
    };
  } catch (error) {
    // The page renders `null` as "this link is expired or invalid", so only a
    // rejected token may resolve to it. A transport failure or a broken server
    // must not be presented to the operator as a dead link.
    if (isRejectedRequestRpcError(error)) {
      return null;
    }

    throw error;
  }
};
