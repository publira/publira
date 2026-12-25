"use server";

import { rpcErrorHasFieldViolation } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { tenantIdFormSchema } from "#lib/auth-input";
import { requireAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  adminIdentitiesCacheTag,
  linkIdentity,
  linkRefusal,
} from "#lib/identities";
import type { IdentityLinkRefusal } from "#lib/identities";
import { getMessagesFor } from "#lib/messages";
import { adminMfaStatusCacheTag, confirmationRejectionMessage } from "#lib/mfa";
import { clearPendingLink, readPendingLink } from "#lib/pending-link";
import { startProviderSignIn } from "#lib/provider-sign-in";
import type { SignInPurpose } from "#lib/provider-sign-in";
import { ACCOUNT_PATH, accountNoticePath } from "#lib/sign-in-notice";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

import { parseConfirmation } from "./mfa-confirmation";

const providerSchema = z.enum(CONSOLE_SIGN_IN_PROVIDERS);

/** Send the operator to the provider a form names, or back when it names none. */
const leaveFor = async (
  formData: FormData,
  intent: Extract<SignInPurpose["intent"], "link" | "link_confirm">
): Promise<never> => {
  const parsed = z
    .object({
      provider: providerSchema,
      tenantId: await tenantIdFormSchema(await getActionLocale(formData)),
    })
    .safeParse({
      provider: formData.get("provider"),
      tenantId: formData.get("tenant_id"),
    });

  if (!parsed.success) {
    redirect(ACCOUNT_PATH);
  }

  const { provider, tenantId } = parsed.data;
  const accessToken = await requireAdminSession();

  const url = await startProviderSignIn(tenantId, provider, {
    accessToken,
    intent,
  });

  redirect(url ?? accountNoticePath("unavailable", provider));
};

/** Send the operator to the provider to choose the account to link. */
export const startLinkAction = async (formData: FormData): Promise<void> => {
  await assertSameOrigin();
  await leaveFor(formData, "link");
};

/** Send the operator to a linked provider to prove it is them linking. */
export const startLinkConfirmAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  await leaveFor(formData, "link_confirm");
};

/** Give up on the account waiting to be linked. */
export const cancelLinkAction = async (): Promise<void> => {
  await assertSameOrigin();
  await clearPendingLink();

  redirect(ACCOUNT_PATH);
};

type LinkOutcome =
  | { kind: "linked" }
  /** The password or the second factor was refused. */
  | { kind: "proof"; state: ActionForm.Result }
  | { kind: "refused"; reason: IdentityLinkRefusal };

const proofRefusal = async (
  cause: unknown,
  locale: Locale
): Promise<ActionForm.Result | null> => {
  const rejected = await confirmationRejectionMessage(cause, locale);

  if (rejected) {
    return { message: rejected, ok: false };
  }

  if (!rpcErrorHasFieldViolation(cause, "password")) {
    return null;
  }

  const t = await getMessagesFor(locale);

  return {
    fieldErrors: {
      password: t("admin.reauthentication.errors.invalid_password"),
    },
    message: t("errors.validation"),
    ok: false,
  };
};

/**
 * Link the account waiting, with the password the operator typed and the
 * second factor beside it where they hold one.
 */
export const linkIdentityAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, tenantIdSchema] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const parsed = z
    .object({ target: providerSchema, tenantId: tenantIdSchema })
    .safeParse({
      target: formData.get("target"),
      tenantId: formData.get("tenant_id"),
    });

  if (!parsed.success) {
    redirect(ACCOUNT_PATH);
  }

  const { target, tenantId } = parsed.data;
  const password = z.string().min(1).safeParse(formData.get("password"));

  if (!password.success) {
    return {
      fieldErrors: {
        password: t("admin.reauthentication.errors.password_required"),
      },
      message: t("errors.validation"),
      ok: false,
    };
  }

  const accessToken = await requireAdminSession();
  const pending = await readPendingLink(accessToken);

  if (!pending) {
    redirect(accountNoticePath("link_expired", target));
  }

  const { identity } = pending;

  const outcome = await withAdminSessionReauth(
    async (): Promise<LinkOutcome> => {
      try {
        await linkIdentity(
          tenantId,
          identity,
          {
            confirmation: parseConfirmation(formData),
            password: password.data,
          },
          accessToken
        );

        return { kind: "linked" };
      } catch (error) {
        const state = await proofRefusal(error, locale);

        return state
          ? { kind: "proof", state }
          : { kind: "refused", reason: linkRefusal(error) };
      } finally {
        updateTag(adminIdentitiesCacheTag(tenantId));
        // A recovery code given as proof is spent, whatever the link came to.
        updateTag(adminMfaStatusCacheTag(tenantId));
      }
    }
  );

  // The account waits on for a proof that was only mistyped.
  if (outcome.kind === "proof") {
    return outcome.state;
  }

  await clearPendingLink();

  redirect(
    accountNoticePath(
      outcome.kind === "linked" ? "linked" : outcome.reason,
      identity.provider
    )
  );
};
