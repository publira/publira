import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { z } from "zod";

import { buildRejectedSessionLoginPath } from "#lib/auth-session";
import {
  identityChangeRefusal,
  linkIdentity,
  loginWithProvider,
  setUpSignInWithProvider,
  unlinkIdentity,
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
import { sealPlatformSessionCookie } from "#lib/session-cookie";
import {
  ACCOUNT_PATH,
  accountNoticePath,
  loginNoticePath,
  setUpNoticePath,
} from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";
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

const confirmPasswordPath = (params: Record<string, string>): string =>
  `/confirm-password?${new URLSearchParams(params).toString()}`;

/**
 * Where an operator who came back without a token goes: the screen they left,
 * which says nothing when they stopped at the provider themselves.
 */
const unansweredPath = (
  purpose: SignInPurpose,
  provider: SignInProvider,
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

    case "setup": {
      return cancelled
        ? confirmPasswordPath({ token: purpose.token })
        : setUpNoticePath("failed", provider, purpose.token);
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
  { nextPath }: PurposeOf<"login">,
  identity: ProviderIdToken
): Promise<string> => {
  const result = await loginWithProvider(identity);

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
    });

    return MFA_PATH;
  }

  await sealPlatformSessionCookie(result.session);

  return nextPath;
};

const finishSetUp = async (
  { token }: PurposeOf<"setup">,
  identity: ProviderIdToken
): Promise<string> => {
  const result = await setUpSignInWithProvider(token, identity);

  if (result.ok) {
    return loginNoticePath("set_up", identity.provider);
  }

  return result.refusal === "invalid_link"
    ? confirmPasswordPath({ status: "invalid" })
    : setUpNoticePath(result.refusal, identity.provider, token);
};

/**
 * Link the account that is waiting, with the sign-in just made as the proof.
 * The notice names the account's provider, not the one signed in to.
 */
const finishLinkConfirm = async (
  { accessToken }: PurposeOf<"link_confirm">,
  proof: ProviderIdToken
): Promise<string> => {
  const pending = await readPendingLink(accessToken);

  if (!pending) {
    return accountNoticePath("link_expired", proof.provider);
  }

  const { identity } = pending;

  try {
    await linkIdentity(identity, { identity: proof }, accessToken);
  } catch (error) {
    const refusal = identityChangeRefusal(error, "link");

    // Another sign-in can still be the right proof, so the account waits on.
    if (refusal !== "unconfirmed") {
      await clearPendingLink();
    }

    return accountNoticePath(refusal, identity.provider);
  }

  await clearPendingLink();

  return accountNoticePath("linked", identity.provider);
};

const finishUnlink = async (
  { accessToken, target }: PurposeOf<"unlink">,
  proof: ProviderIdToken
): Promise<string> => {
  try {
    await unlinkIdentity(target, { identity: proof }, accessToken);
  } catch (error) {
    return accountNoticePath(identityChangeRefusal(error, "unlink"), target);
  }

  return accountNoticePath("unlinked", target);
};

const finish = async (
  purpose: SignInPurpose,
  identity: ProviderIdToken
): Promise<string> => {
  switch (purpose.intent) {
    case "login": {
      return finishLogin(purpose, identity);
    }

    case "setup": {
      return finishSetUp(purpose, identity);
    }

    case "link": {
      if (await writePendingLink(identity, purpose.accessToken)) {
        return ACCOUNT_PATH;
      }

      // Trying again brings the same token, so only fewer claims help.
      console.warn(
        `[web-platform] the ID token from ${identity.provider} is too large to link; have the client add fewer claims to it`
      );

      return accountNoticePath("failed", identity.provider);
    }

    case "link_confirm": {
      return finishLinkConfirm(purpose, identity);
    }

    case "unlink": {
      return finishUnlink(purpose, identity);
    }

    default: {
      return reauthenticatedPath({
        attempt: purpose.attempt,
        outcome: await reauthenticateWithProvider(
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
  { params }: RouteContext<"/api/v1/auth/[provider]/callback">
) => {
  const { provider: segment } = await params;
  const provider = z.enum(SIGN_IN_PROVIDERS).safeParse(segment);

  if (!provider.success) {
    return new Response(null, { status: 404 });
  }

  const [signInRequest, form] = await Promise.all([
    readSignInRequest(),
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
        `[web-platform] ${provider.data} answered a sign-in without a token`,
        form.error ?? "no error"
      );
    }

    return seeOther(unansweredPath(purpose, provider.data, cancelled));
  }

  try {
    return seeOther(
      await finish(purpose, {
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
