import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { isFormText, optionalTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

/** Mirrors the server, which stays the authority. */
const GOOGLE_CLIENT_ID_RE = /^\d+-[0-9a-z]+\.apps\.googleusercontent\.com$/u;

/**
 * A UUID as Microsoft shows one. `guid` checks the shape only: a directory ID
 * is not RFC-versioned.
 */
const microsoftIdFormSchema = (message: string) =>
  optionalTrimmedString().pipe(z.guid({ error: message }).toLowerCase());

/** The revision the form was rendered at, which the save states. */
const revisionFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.preprocess(
    (value) => (isFormText(value) ? value.trim() : ""),
    z
      .string()
      .regex(
        /^\d{1,19}$/u,
        t("admin.settings.console_sign_in.validation.revision_invalid")
      )
      .transform(BigInt)
  );
};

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
          t("admin.settings.sign_in.validation.client_id_invalid")
        )
    ),
    revision: await revisionFormSchema(locale),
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
      t("admin.settings.sign_in.validation.microsoft_client_id_invalid")
    ),
    directoryId: microsoftIdFormSchema(
      t("admin.settings.console_sign_in.validation.directory_id_invalid")
    ),
    revision: await revisionFormSchema(locale),
  });
};

export const removeClientFormFields = {
  provider: "value",
  revision: "value",
} as const;

export const removeClientFormSchema = async (locale: Locale) =>
  z.object({
    provider: z.enum(CONSOLE_SIGN_IN_PROVIDERS),
    revision: await revisionFormSchema(locale),
  });

export const providerMfaFormFields = {
  providerMfa: { kind: "value", name: "provider_mfa" },
  revision: "value",
} as const;

export const providerMfaFormSchema = async (locale: Locale) =>
  z.object({
    providerMfa: z.enum(["off", "on"]),
    revision: await revisionFormSchema(locale),
  });

export const passwordSignInFormFields = {
  passwordSignIn: { kind: "value", name: "password_sign_in" },
  revision: "value",
} as const;

export const passwordSignInFormSchema = async (locale: Locale) =>
  z.object({
    passwordSignIn: z.enum(["off", "on"]),
    revision: await revisionFormSchema(locale),
  });
