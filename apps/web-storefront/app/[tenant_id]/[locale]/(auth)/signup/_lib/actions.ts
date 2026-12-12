"use server";

import { rpcErrorMessage } from "@publira/api-client/error-messages";
import { rethrowUnclassifiedRpcError } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { signupPublic } from "#lib/auth";
import {
  birthDateFormSchema,
  emailFormSchema,
  newPasswordFormSchema,
  tenantIdFormSchema,
} from "#lib/auth-input";
import { authRequestRefusalMessage } from "#lib/auth-request-refusal-message";
import { tenantSiteTag } from "#lib/cache-tags";
import { assertSameOrigin } from "#lib/csrf";
import {
  setEmailFlashCookie,
  SIGNUP_PENDING_EMAIL_COOKIE,
} from "#lib/email-flash-cookie";
import { emailRefusalMessage } from "#lib/email-refusal-message";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { getMessagesFor } from "#lib/messages";
import { passwordRefusalMessage } from "#lib/password-refusal-message";
import { readConsentPageVersionIds } from "#lib/tenant";
import { tenantLocalePath } from "#lib/tenant-locale-path";

import { sameVersions } from "./consent";

const signupFormSchema = async (locale: Locale) => {
  const [t, birthDate, email, password, tenantId] = await Promise.all([
    getMessagesFor(locale),
    birthDateFormSchema(locale),
    emailFormSchema(locale),
    newPasswordFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  const confirmRequired = t("storefront.auth.errors.password_confirm_required");
  const nameRequired = t("storefront.auth.errors.name_required");

  return z
    .object({
      // The versions of the pages the form displayed, which may since have
      // been superseded.
      agreedPageVersionIds: z.array(z.string().trim().min(1)).max(2),
      confirmPassword: z
        .string({ error: confirmRequired })
        .min(1, confirmRequired)
        .max(1024, t("storefront.auth.errors.password_confirm_too_long")),
      consent: z.string().optional(),
      locale: localeFormSchema,
      name: z
        .string({ error: nameRequired })
        .trim()
        .min(1, nameRequired)
        .max(100, t("storefront.auth.errors.name_too_long")),
      birthDate,
      email,
      password,
      tenantId,
    })
    .refine((value) => value.password === value.confirmPassword, {
      error: t("storefront.auth.errors.password_mismatch"),
      path: ["confirmPassword"],
    })
    .refine(
      (value) =>
        value.agreedPageVersionIds.length === 0 || value.consent !== undefined,
      {
        error: t("storefront.auth.errors.consent_required"),
        path: ["consent"],
      }
    );
};

export const signupAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  // The locale field falls back rather than failing, so a rejected submission
  // is still worded in the reader's language.
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const [t, schema] = await Promise.all([
    getMessagesFor(submittedLocale),
    signupFormSchema(submittedLocale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      agreedPageVersionIds: "values",
      birthDate: "value",
      confirmPassword: "value",
      consent: "value",
      email: "value",
      locale: "value",
      name: "value",
      password: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale: submittedLocale }),
      ok: false,
    };
  }

  const {
    agreedPageVersionIds,
    birthDate,
    email,
    locale,
    name,
    password,
    tenantId,
  } = parsed.data;

  // Sent only while they are still the published versions: a reader who
  // opened a link from the form read whatever was published then, so older
  // versions would record consent to text they were never shown.
  let publishedVersionIds: string[];

  try {
    publishedVersionIds = await readConsentPageVersionIds(tenantId, locale);
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.auth.errors.signup_failed"),
        {
          locale: submittedLocale,
        }
      ),
      ok: false,
    };
  }

  if (
    publishedVersionIds.length > 0 &&
    !sameVersions(agreedPageVersionIds, publishedVersionIds)
  ) {
    // The form's cached pages are the stale ones, so dropping them is what
    // re-renders it with the current pages to agree to.
    updateTag(tenantSiteTag(tenantId));

    return {
      message: t("storefront.auth.errors.consent_changed"),
      ok: false,
    };
  }

  const signup = await signupPublic({
    agreedPageVersionIds: publishedVersionIds,
    birthDate,
    email,
    name,
    password,
    tenantId,
  });

  if (!signup.ok && "signUpClosed" in signup) {
    // The page that offered the form read sign-up as open from a cache the
    // setting has since changed under, so dropping it is what re-renders the
    // page with the tenant's notice in place of the form.
    updateTag(tenantSiteTag(tenantId));

    return {
      message: t("storefront.auth.sign_up_closed.default_message"),
      ok: false,
    };
  }

  if (!signup.ok) {
    return {
      message: authRequestRefusalMessage(
        t,
        signup.refusal,
        emailRefusalMessage(
          t,
          signup.emailRefusal,
          passwordRefusalMessage(
            t,
            signup.passwordRefusal,
            t("storefront.auth.errors.signup_failed")
          )
        )
      ),
      ok: false,
    };
  }

  // Every accepted sign-up ends here, including one whose address already has
  // an account: the reader is told to open their mail, and only the mail says
  // which of the two happened.
  await setEmailFlashCookie(SIGNUP_PENDING_EMAIL_COOKIE, email);

  const pendingPath = await tenantLocalePath(
    tenantId,
    locale,
    "/signup/pending"
  );

  redirect(pendingPath);
};
