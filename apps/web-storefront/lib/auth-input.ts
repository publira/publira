/**
 * Shared zod schemas for web-storefront's untrusted auth / settings input.
 *
 * `searchParams` go through `@publira/utils/search-params` so a missing,
 * conflicting, or over-long query never reaches the page as a raw
 * `string | string[]`. Form fields go through `@publira/utils/form-data` at
 * the call site; the schemas here describe what those fields may contain.
 *
 * `returnTo` is sanitized here (not after a successful parse) so every
 * consumer — login query, login form, error-redirect builder — shares one
 * open-redirect rule.
 *
 * A schema whose rejection reaches the reader is a function of the **locale**
 * rather than a module constant: the wording depends on the request's locale,
 * which only a Server Action or a suspended section can resolve. Each such
 * schema resolves its own copy from that locale rather than being handed an
 * accessor, so a caller passes the value it already has and nothing else.
 */

import type { Locale } from "@publira/i18n";
import { plainDateOrNull } from "@publira/utils";
import { toFormDataInput } from "@publira/utils/form-data";
import {
  isPasswordTooLong,
  isPasswordTooShort,
  PASSWORD_MIN_LENGTH,
} from "@publira/utils/password";
import { searchParamString } from "@publira/utils/search-params";
import { z } from "zod";

import type { PasswordRefusal } from "./auth";
import { sanitizeRedirectPath } from "./auth-shared";
import { getMessagesFor } from "./messages";
import { isTenantIdFormat } from "./tenant-id-format";

/** Paths in `returnTo` can carry a query string; 255 would clip real ones. */
const RETURN_TO_MAX_LENGTH = 2048;

/** 32-byte token encoded as hex (`server/api/publicapi/auth_handlers.go`). */
const AUTH_TOKEN_PATTERN = /^[0-9a-fA-F]{64}$/u;

/** Whether a submitted field holds text rather than a file or nothing. */
const isText = (value: unknown): value is string => typeof value === "string";

export const returnToSearchParamSchema = searchParamString({
  fallback: "/",
  maxLength: RETURN_TO_MAX_LENGTH,
}).transform((value) => sanitizeRedirectPath(value));

/**
 * Hidden form field. Missing, over-long, or non-string values become the same
 * "/" default as the query schema — without `ZodCatch`, which lint reads as
 * `Promise.catch`.
 */
export const returnToFormSchema = z.preprocess((value) => {
  if (!isText(value)) {
    return "/";
  }

  const trimmed = value.trim();

  if (trimmed.length === 0 || trimmed.length > RETURN_TO_MAX_LENGTH) {
    return "/";
  }

  return sanitizeRedirectPath(trimmed);
}, z.string());

/** Flash / error query shown on a page. Invalid values hide the message. */
export const errorSearchParamSchema = searchParamString({ fallback: "" });

/**
 * Email confirmation / password-reset token. Anything that is not the 64-char
 * hex the server issues is treated as "no token" so the page can show the
 * existing invalid-link copy instead of forwarding garbage to the RPC.
 */
export const authTokenSearchParamSchema = searchParamString({
  fallback: "",
  maxLength: 64,
}).transform((value) => (AUTH_TOKEN_PATTERN.test(value) ? value : ""));

/**
 * The tenant id as a shape check, with no reader-facing wording.
 *
 * `tenant_id` is written by `proxy.ts` and carried in a hidden field, so a
 * rejected value means the request never came through the site. Callers that
 * answer such a request without showing a message — a Route Handler, an Action
 * that returns early or words the whole rejection itself — use this one and
 * stay free of the catalog.
 */
export const tenantIdSchema = z.string().trim().refine(isTenantIdFormat);

/**
 * The tenant a refused form names, for the path the reader is sent back to, or
 * `null` when it names none. The schema that refused the form hands over no
 * values, not even of the fields that passed.
 */
export const submittedTenantId = (formData: FormData): string | null =>
  tenantIdSchema.safeParse(
    toFormDataInput(formData, { tenantId: "value" }).tenantId
  ).data ?? null;

/**
 * The `PublicKeyCredential` a passkey ceremony produced, as its `toJSON()`
 * serialized it. Only its presence and size are checked here: the API parses
 * and verifies it against the ceremony it began, and an assertion runs to a
 * few hundred bytes, so the bound only stops a body no authenticator writes.
 */
export const passkeyCredentialFormSchema = z
  .string()
  .trim()
  .min(1)
  .max(64 * 1024);

export const authTokenFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .string()
    .trim()
    .refine((value) => AUTH_TOKEN_PATTERN.test(value), {
      error: t("storefront.auth.fields.validation.invalid_token"),
    });
};

export const tenantIdFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const missing = t("storefront.auth.fields.validation.tenant_missing");

  return z
    .string({ error: missing })
    .trim()
    .refine(isTenantIdFormat, { error: missing });
};

export const emailFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const required = t("storefront.auth.fields.validation.email_required");

  return z
    .string({ error: required })
    .trim()
    .min(1, required)
    .pipe(z.email(t("storefront.auth.fields.validation.email_invalid")));
};

/** Matches `oldestPlausibleAge` in `server/internal/ageverification`. */
const OLDEST_PLAUSIBLE_AGE = 130;

/**
 * `<input type="date">` value, and `""` from a form the tenant's rule did not
 * make ask. The bound is one day ahead of UTC because the server counts the
 * date against the tenant's own calendar day, which can already be tomorrow.
 */
export const birthDateFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const invalid = t("storefront.auth.fields.validation.birth_date_invalid");
  const latestToday = Temporal.Now.plainDateISO("UTC").add({ days: 1 });

  return z.preprocess(
    (value) => (isText(value) ? value.trim() : ""),
    z.string().refine((value) => {
      if (value === "") {
        return true;
      }

      const born = plainDateOrNull(value);

      if (!born || Temporal.PlainDate.compare(born, latestToday) > 0) {
        return false;
      }

      return (
        latestToday.since(born, { largestUnit: "year" }).years <=
        OLDEST_PLAUSIBLE_AGE
      );
    }, invalid)
  );
};

export const passwordFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const required = t("storefront.auth.fields.validation.password_required");

  return z.string({ error: required }).min(1, required).max(1024);
};

/**
 * A password the account is being given, by a sign-up, a reset, or a change.
 * The API refuses one outside the length `@publira/utils/password` states;
 * checking it here says why before the request is sent. A password typed to
 * sign in or to confirm the current one stays {@link passwordFormSchema}: an
 * account given a shorter one before the rule still has to be able to use it.
 */
export const newPasswordFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const required = t("storefront.auth.fields.validation.password_required");

  return z
    .string({ error: required })
    .min(1, required)
    .refine((value) => !isPasswordTooShort(value), {
      error: t("storefront.auth.fields.validation.password_too_short", {
        count: PASSWORD_MIN_LENGTH,
      }),
      params: { passwordRefusal: "too_short" },
    })
    .refine((value) => !isPasswordTooLong(value), {
      error: t("storefront.auth.fields.validation.password_too_long"),
      params: { passwordRefusal: "too_long" },
    });
};

/**
 * Which length rule an issue of {@link newPasswordFormSchema} refused the
 * password for, for a caller that answers with a code rather than with the
 * issue's own sentence.
 */
export const newPasswordRefusalOf = (
  issue: z.core.$ZodIssue
): PasswordRefusal | undefined => {
  if (issue.code !== "custom") {
    return undefined;
  }

  const refusal: unknown = issue.params?.passwordRefusal;

  return refusal === "too_long" || refusal === "too_short"
    ? refusal
    : undefined;
};
