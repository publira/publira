/**
 * What the Action of a form with several inputs answers when it refuses what
 * was posted, before or without asking the API: each message beside its field,
 * under the name the form posts that field by.
 */

import type { Locale } from "@publira/i18n";
import {
  toFieldErrors,
  toSubmittedFieldErrors,
  validationErrorMessage,
} from "@publira/utils/field-errors";
import type { SubmittedFieldName } from "@publira/utils/field-errors";
import type { FormDataFieldSpec } from "@publira/utils/form-data";
import { z } from "zod";

export interface RefusedForm<Name extends string = string> {
  fieldErrors: Partial<Record<Name, string>>;
  message: string;
  ok: false;
}

interface RefusedFormOptions<Key> {
  /**
   * The fields no control on screen holds: a record's id, a revision, or one
   * in a dialog that submitting closes. Nothing beside the control could show
   * what is wrong with it, so the form's message says it.
   */
  hidden?: readonly Key[];
  locale: Locale;
}

/**
 * The state for a failed `safeParse` of what `toFormDataInput` read with
 * `fields`.
 */
export const refusedForm = <
  T,
  const F extends Record<string, FormDataFieldSpec>,
>(
  error: z.ZodError<T>,
  fields: F,
  { hidden = [], locale }: RefusedFormOptions<keyof F & string>
): RefusedForm<SubmittedFieldName<F>> => {
  const fieldErrors: Partial<Record<string, string>> = toFieldErrors(error);
  const [formError] = z.flattenError(error).formErrors;

  const hiddenError = hidden
    .map((key) => fieldErrors[key])
    .find((message) => message !== undefined);

  return {
    fieldErrors: toSubmittedFieldErrors(fieldErrors, fields),
    message: formError ?? hiddenError ?? validationErrorMessage(locale),
    ok: false,
  };
};

/** The state for one field refused by a check made outside the schema. */
export const refusedField = <Name extends string>(
  name: Name,
  message: string,
  locale: Locale
): RefusedForm<Name> => ({
  // SAFETY: the object holds exactly the one key `name` is.
  fieldErrors: { [name]: message } as Partial<Record<Name, string>>,
  message: validationErrorMessage(locale),
  ok: false,
});
