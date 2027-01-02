import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { optionalTrimmedString, revisionFormSchema } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

/** Mirrors the server, which stays the authority. */
const GOOGLE_CLIENT_ID_RE = /^\d+-[0-9a-z]+\.apps\.googleusercontent\.com$/u;

/**
 * A UUID as Microsoft shows one. `guid` checks the shape only: a directory ID
 * is not RFC-versioned.
 */
const microsoftIdFormSchema = (message: string) =>
  optionalTrimmedString().pipe(z.guid({ error: message }).toLowerCase());

export const googleClientFormFields = {
  clientId: { kind: "value", name: "client_id" },
  revision: "value",
} as const;

export const googleClientFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    clientId: optionalTrimmedString().pipe(
      z
        .string()
        .regex(
          GOOGLE_CLIENT_ID_RE,
          t("platform.sign_in.google.validation.client_id_invalid")
        )
    ),
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
  });
};

export const microsoftClientFormFields = {
  clientId: { kind: "value", name: "client_id" },
  directoryId: { kind: "value", name: "directory_id" },
  revision: "value",
} as const;

export const microsoftClientFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    clientId: microsoftIdFormSchema(
      t("platform.sign_in.microsoft.validation.client_id_invalid")
    ),
    directoryId: microsoftIdFormSchema(
      t("platform.sign_in.microsoft.validation.directory_id_invalid")
    ),
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
  });
};

export const removeClientFormFields = {
  provider: "value",
  revision: "value",
} as const;

export const removeClientFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    provider: z.enum(SIGN_IN_PROVIDERS),
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
  });
};

export const providerMfaFormFields = {
  providerMfa: { kind: "value", name: "provider_mfa" },
  revision: "value",
} as const;

export const providerMfaFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    providerMfa: z.enum(["off", "on"]),
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
  });
};

export const passwordSignInFormFields = {
  passwordSignIn: { kind: "value", name: "password_sign_in" },
  revision: "value",
} as const;

export const passwordSignInFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    passwordSignIn: z.enum(["off", "on"]),
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
  });
};
