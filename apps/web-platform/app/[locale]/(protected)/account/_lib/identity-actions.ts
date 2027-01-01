"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import {
  requirePlatformSession,
  withPlatformSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  identityChangeRefusal,
  linkIdentity,
  PLATFORM_IDENTITIES_CACHE_TAG,
  unlinkIdentity,
} from "#lib/identities";
import type { IdentityChangeRefusal } from "#lib/identities";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { PLATFORM_MFA_STATUS_CACHE_TAG } from "#lib/mfa";
import {
  missingProofMessage,
  parseTypedProof,
  proofRefusal,
} from "#lib/operator-proof";
import type { ProofRefusal } from "#lib/operator-proof";
import { clearPendingLink, readPendingLink } from "#lib/pending-link";
import { startProviderSignIn } from "#lib/provider-sign-in";
import type { SignInPurpose } from "#lib/provider-sign-in";
import { ACCOUNT_PATH, accountNoticePath } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

const providerSchema = z.enum(SIGN_IN_PROVIDERS);

/**
 * Clear the reads a link or an unlink may have changed, whatever it came to: a
 * refusal is audited, and a recovery code given as proof is spent.
 */
const clearIdentityReads = (): void => {
  updateTag(PLATFORM_IDENTITIES_CACHE_TAG);
  updateTag(PLATFORM_MFA_STATUS_CACHE_TAG);
  updateTag(platformAuditLogsCacheTag);
};

/** The provider a form names, or the account screen again for one it cannot. */
const requireProvider = (
  formData: FormData,
  name: "provider" | "target"
): SignInProvider => {
  const parsed = providerSchema.safeParse(formData.get(name));

  return parsed.success ? parsed.data : redirect(ACCOUNT_PATH);
};

const leaveFor = async (
  provider: SignInProvider,
  purpose: SignInPurpose
): Promise<never> => {
  const url = await startProviderSignIn(provider, purpose);

  redirect(url ?? accountNoticePath("unavailable", provider));
};

/** Send the operator to the provider to choose the account to link. */
export const startLinkAction = async (formData: FormData): Promise<void> => {
  await assertSameOrigin();
  const provider = requireProvider(formData, "provider");
  const accessToken = await requirePlatformSession();

  await leaveFor(provider, { accessToken, intent: "link" });
};

/** Send the operator to a linked provider to prove it is them linking. */
export const startLinkConfirmAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const provider = requireProvider(formData, "provider");
  const accessToken = await requirePlatformSession();

  await leaveFor(provider, { accessToken, intent: "link_confirm" });
};

/** Send the operator to a linked provider to prove it is them unlinking `target`. */
export const startUnlinkAction = async (formData: FormData): Promise<void> => {
  await assertSameOrigin();
  const provider = requireProvider(formData, "provider");
  const target = requireProvider(formData, "target");
  const accessToken = await requirePlatformSession();

  await leaveFor(provider, { accessToken, target, intent: "unlink" });
};

/** Give up on the account waiting to be linked. */
export const cancelLinkAction = async (): Promise<void> => {
  await assertSameOrigin();
  await clearPendingLink();

  redirect(ACCOUNT_PATH);
};

type ChangeOutcome =
  | { kind: "done" }
  | { kind: "proof"; refusal: ProofRefusal }
  | { kind: "refused"; reason: IdentityChangeRefusal };

/** Link the account waiting, with the password or code the operator typed. */
export const linkIdentityAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const proof = parseTypedProof(formData);

  if (!proof) {
    return { ...(await missingProofMessage(formData, locale)), ok: false };
  }

  const pending = await readPendingLink(await requirePlatformSession());

  if (!pending) {
    redirect(
      accountNoticePath("link_expired", requireProvider(formData, "target"))
    );
  }

  const { identity } = pending;

  const outcome = await withPlatformSessionReauth(
    async (): Promise<ChangeOutcome> => {
      try {
        await linkIdentity(identity, proof);

        return { kind: "done" };
      } catch (error) {
        const refusal = await proofRefusal(error, locale);

        return refusal
          ? { kind: "proof", refusal }
          : { kind: "refused", reason: identityChangeRefusal(error, "link") };
      } finally {
        clearIdentityReads();
      }
    }
  );

  // The account waits on for a proof that was only mistyped.
  if (outcome.kind === "proof") {
    return { ...outcome.refusal, ok: false };
  }

  await clearPendingLink();

  redirect(
    accountNoticePath(
      outcome.kind === "done" ? "linked" : outcome.reason,
      identity.provider
    )
  );
};

/** Unlink a provider account, with the password or code the operator typed. */
export const unlinkIdentityAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const t = await getMessagesFor(locale);
  const target = requireProvider(formData, "target");
  const proof = parseTypedProof(formData);

  if (!proof) {
    return { ...(await missingProofMessage(formData, locale)), ok: false };
  }

  const outcome = await withPlatformSessionReauth(
    async (): Promise<ChangeOutcome> => {
      try {
        await unlinkIdentity(target, proof);

        return { kind: "done" };
      } catch (error) {
        const refusal = await proofRefusal(error, locale);

        return refusal
          ? { kind: "proof", refusal }
          : { kind: "refused", reason: identityChangeRefusal(error, "unlink") };
      } finally {
        clearIdentityReads();
      }
    }
  );

  if (outcome.kind === "done") {
    redirect(accountNoticePath("unlinked", target));
  }

  if (outcome.kind === "proof") {
    return { ...outcome.refusal, ok: false };
  }

  // Said in the dialog, which stays open over the notice a redirect would show.
  switch (outcome.reason) {
    case "last_method": {
      return {
        message: t("platform.settings.linked.errors.last_method"),
        ok: false,
      };
    }

    case "rate_limited": {
      return { message: t("errors.rpc.rate_limited"), ok: false };
    }

    default: {
      return { message: t("platform.settings.linked.failed"), ok: false };
    }
  }
};
