import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { z } from "zod";

import { buildRejectedSessionLoginPath } from "#lib/auth-session";
import {
  acceptInvitationWithProvider,
  linkIdentity,
  linkRefusal,
  loginWithProvider,
} from "#lib/identities";
import { MFA_PATH, writeMfaChallenge } from "#lib/mfa-challenge";
import {
  clearPendingLink,
  readPendingLink,
  writePendingLink,
} from "#lib/pending-link";
import {
  clearSignInRequest,
  isExpectedState,
  readSignInRequest,
} from "#lib/provider-sign-in";
import type { SignInPurpose } from "#lib/provider-sign-in";
import { reauthenticateWithProvider } from "#lib/reauthentication";
import { reauthenticatedPath } from "#lib/reauthentication-channel";
import { sealAdminSessionCookie } from "#lib/session-cookie";
import {
  ACCOUNT_PATH,
  accountNoticePath,
  invitationNoticePath,
  loginNoticePath,
} from "#lib/sign-in-notice";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";
import type { ProviderIdToken } from "#lib/sign-in-providers";

/** What a provider posts back. `error` replaces the token. */
const callbackFormSchema = z.object({
  error: z.string().optional(),
  id_token: z.string().optional(),
  state: z.string(),
});

const readCallbackForm = async (request: Request) => {
  try {
    const formData = await request.formData();

    const parsed = callbackFormSchema.safeParse(
      Object.fromEntries(
        [...formData.entries()].filter(
          (entry): entry is [string, string] => typeof entry[1] === "string"
        )
      )
    );

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/**
 * A 303, so the browser follows with a GET. The answer is a document
 * navigation, so no client cache of an earlier session survives it.
 */
const seeOther = (location: string) =>
  new Response(null, { headers: { Location: location }, status: 303 });

type PurposeOf<TIntent extends SignInPurpose["intent"]> = Extract<
  SignInPurpose,
  { intent: TIntent }
>;

/**
 * Where an operator who came back without a token goes: the screen they left,
 * which says nothing when they stopped at the provider themselves.
 */
const unansweredPath = (
  purpose: SignInPurpose,
  provider: ConsoleSignInProvider,
  cancelled: boolean
): string => {
  switch (purpose.intent) {
    case "login": {
      if (!cancelled) {
        return loginNoticePath("failed", provider, purpose.nextPath);
      }

      return purpose.nextPath === "/"
        ? "/login"
        : `/login?${new URLSearchParams({ next: purpose.nextPath }).toString()}`;
    }

    case "accept_invite": {
      return cancelled
        ? `/accept-invite?${new URLSearchParams({ token: purpose.token }).toString()}`
        : invitationNoticePath("failed", provider, purpose.token);
    }

    case "reauthenticate": {
      return reauthenticatedPath({
        attempt: purpose.attempt,
        outcome: cancelled ? "cancelled" : "failed",
      });
    }

    default: {
      return cancelled ? ACCOUNT_PATH : accountNoticePath("failed", provider);
    }
  }
};

const finishLogin = async (
  tenantId: string,
  { nextPath }: PurposeOf<"login">,
  identity: ProviderIdToken
): Promise<string> => {
  const result = await loginWithProvider(tenantId, identity);

  if (!result.ok) {
    return loginNoticePath(result.refusal, identity.provider, nextPath);
  }

  if (result.kind === "challenge") {
    const { challengeKind, expiresAt, ...challenge } = result.challenge;

    await writeMfaChallenge({
      ...challenge,
      expiresAt: expiresAt.toString(),
      kind: challengeKind,
      nextPath,
      tenantId,
    });

    return MFA_PATH;
  }

  await sealAdminSessionCookie(tenantId, result.session);

  return nextPath;
};

const finishAcceptInvite = async (
  tenantId: string,
  { token }: PurposeOf<"accept_invite">,
  identity: ProviderIdToken
): Promise<string> => {
  const result = await acceptInvitationWithProvider(tenantId, token, identity);

  return result.ok
    ? loginNoticePath("accepted", identity.provider)
    : invitationNoticePath(result.refusal, identity.provider, token);
};

/**
 * Link the account that is waiting, with the sign-in just made as the proof.
 * The notice names the account's provider, not the one signed in to.
 */
const finishLinkConfirm = async (
  tenantId: string,
  { accessToken }: PurposeOf<"link_confirm">,
  proof: ProviderIdToken
): Promise<string> => {
  const pending = await readPendingLink(accessToken);

  if (!pending) {
    return accountNoticePath("link_expired", proof.provider);
  }

  const { identity } = pending;

  try {
    await linkIdentity(tenantId, identity, { identity: proof }, accessToken);
  } catch (error) {
    const refusal = linkRefusal(error);

    // Another sign-in can still be the right proof, so the account waits on.
    if (refusal !== "unconfirmed") {
      await clearPendingLink();
    }

    return accountNoticePath(refusal, identity.provider);
  }

  await clearPendingLink();

  return accountNoticePath("linked", identity.provider);
};

const finish = async (
  tenantId: string,
  purpose: SignInPurpose,
  identity: ProviderIdToken
): Promise<string> => {
  switch (purpose.intent) {
    case "login": {
      return finishLogin(tenantId, purpose, identity);
    }

    case "accept_invite": {
      return finishAcceptInvite(tenantId, purpose, identity);
    }

    case "link": {
      if (await writePendingLink(identity, purpose.accessToken)) {
        return ACCOUNT_PATH;
      }

      // Trying again brings the same token, so only fewer claims help.
      console.warn(
        `[web-admin] the ID token from ${identity.provider} is too large to link; have the client add fewer claims to it`
      );

      return accountNoticePath("failed", identity.provider);
    }

    case "link_confirm": {
      return finishLinkConfirm(tenantId, purpose, identity);
    }

    default: {
      return reauthenticatedPath({
        attempt: purpose.attempt,
        outcome: await reauthenticateWithProvider(
          tenantId,
          identity,
          purpose.accessToken
        ),
      });
    }
  }
};

/**
 * Where Google and Microsoft post an operator back to, from their own site.
 * The state it echoes and the nonce in its token tie the answer to the request
 * this browser made.
 */
export const POST = async (
  request: Request,
  { params }: RouteContext<"/[tenant_id]/api/v1/auth/[provider]/callback">
) => {
  const { provider: segment, tenant_id: tenantId } = await params;
  const provider = z.enum(CONSOLE_SIGN_IN_PROVIDERS).safeParse(segment);

  if (!provider.success) {
    return new Response(null, { status: 404 });
  }

  const [signInRequest, form] = await Promise.all([
    readSignInRequest(tenantId),
    readCallbackForm(request),
  ]);

  if (
    !signInRequest ||
    signInRequest.provider !== provider.data ||
    !form ||
    !isExpectedState(signInRequest.state, form.state)
  ) {
    // Nothing on hand says which screen the operator came from. The request
    // stays: it can be a later sign-in's, still under way in another window.
    return seeOther(loginNoticePath("failed", provider.data));
  }

  await clearSignInRequest();

  const { nonce, purpose } = signInRequest;

  if (form.error || !form.id_token) {
    const cancelled = form.error === "access_denied";

    if (!cancelled) {
      // What went wrong is the client's registration at the provider, such as
      // ID tokens not being allowed, which only the code says.
      console.warn(
        `[web-admin] ${provider.data} answered a sign-in without a token`,
        form.error ?? "no error"
      );
    }

    return seeOther(unansweredPath(purpose, provider.data, cancelled));
  }

  try {
    return seeOther(
      await finish(tenantId, purpose, {
        nonce,
        idToken: form.id_token,
        provider: provider.data,
      })
    );
  } catch (error) {
    // Only a call made on a session reaches here: the session ended while the
    // operator was at the provider.
    if (!isUnauthenticatedRpcError(error)) {
      throw error;
    }

    return seeOther(await buildRejectedSessionLoginPath(ACCOUNT_PATH));
  }
};
