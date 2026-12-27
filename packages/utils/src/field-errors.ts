/**
 * `safeParse` failure → the shape a Server Action's state object needs.
 *
 * Every app models a rejected submission as "one message for the form, plus at
 * most one message per field", so the flattened zod error is reshaped once here
 * instead of each action writing `flatten().fieldErrors[field]?.[0]` by hand.
 *
 * ```ts
 * const parsed = schema.safeParse(input);
 * if (!parsed.success) {
 *   return {
 *     fieldErrors: toFieldErrors(parsed.error),
 *     message: validationErrorMessage(locale),
 *     ok: false,
 *   };
 * }
 * ```
 *
 * Only top-level fields are reported, which is the shape of a form schema.
 */

import type { Locale } from "@publira/i18n";
import { sharedMessage } from "@publira/i18n/catalog";
import { z } from "zod";

import { submittedFieldName } from "./form-data";
import type { FormDataFieldSpec } from "./form-data";

/** Shared wording so a rejected form reads the same in all three apps. */
export const validationErrorMessage = (locale: Locale): string =>
  sharedMessage("errors.validation", locale);

/** At most one message per schema field, ready to hand to the form controls. */
export type FieldErrors<T> = {
  [K in keyof T]?: string;
};

export interface FormErrorMessageOptions {
  /** Used when the error carries no message at all. Default: {@link validationErrorMessage} for `locale`. */
  fallback?: string;
  /** UI locale the rejection is worded in. */
  locale: Locale;
}

/**
 * First message per field. Later issues on the same field are dropped: a form
 * control shows one message, and the first one is the one that made the value
 * invalid.
 */
export const toFieldErrors = <T>(error: z.ZodError<T>): FieldErrors<T> => {
  const fieldErrors: Partial<Record<string, string[]>> =
    z.flattenError(error).fieldErrors;

  const result: Record<string, string> = {};

  for (const [field, messages] of Object.entries(fieldErrors)) {
    const message = messages?.[0];

    if (message) {
      result[field] = message;
    }
  }

  // SAFETY: every key of `result` was copied from `fieldErrors`, whose keys
  // are the top-level fields of `T`, and every value is a message string.
  return result as FieldErrors<T>;
};

/** The names a form posts the fields declared for `toFormDataInput` by. */
export type SubmittedFieldName<F extends Record<string, FormDataFieldSpec>> = {
  [K in keyof F & string]: F[K] extends { name: infer N extends string }
    ? N
    : K;
}[keyof F & string];

/**
 * Field errors keyed by the object keys of `fields`, under the names the form
 * posts those fields by, which are what its controls are named. A key `fields`
 * does not declare, such as one built per row, is taken to be such a name
 * already.
 */
export const toSubmittedFieldErrors = <
  const F extends Record<string, FormDataFieldSpec>,
>(
  fieldErrors: Partial<Record<string, string>>,
  fields: F
): Partial<Record<SubmittedFieldName<F>, string>> => {
  const result: Partial<Record<string, string>> = {};

  for (const [key, message] of Object.entries(fieldErrors)) {
    const spec = Object.hasOwn(fields, key) ? fields[key] : undefined;

    result[spec ? submittedFieldName(key, spec) : key] = message;
  }

  // SAFETY: every declared key was replaced by the name `SubmittedFieldName`
  // reads from the same `fields`, and every value is a message string.
  return result as Partial<Record<SubmittedFieldName<F>, string>>;
};

/**
 * Single message for an Action state that has no per-field slot. A form-level
 * issue (a cross-field rule, e.g. "end must be after start") wins over a field
 * issue, since no control would ever display it.
 */
export const toFormErrorMessage = <T>(
  error: z.ZodError<T>,
  options: FormErrorMessageOptions
): string => {
  const flattened = z.flattenError(error);
  const fieldErrors: Partial<Record<string, string[]>> = flattened.fieldErrors;
  const [formError] = flattened.formErrors;

  if (formError) {
    return formError;
  }

  for (const messages of Object.values(fieldErrors)) {
    const message = messages?.[0];

    if (message) {
      return message;
    }
  }

  return options.fallback ?? validationErrorMessage(options.locale);
};
