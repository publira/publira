import { z } from "zod";

/** The API's `SecretUpdateMode`, which every settings RPC that stores a secret takes. */
export const SECRET_UPDATE_MODE_UNCHANGED = 1;
export const SECRET_UPDATE_MODE_REPLACE = 2;
export const SECRET_UPDATE_MODE_CLEAR = 3;

/**
 * What a form did with a stored secret: kept it, replaced it, or removed it.
 * Every secret field posts one of these and its Action maps it with
 * `toSecretUpdateMode`, so a field means the same on every screen.
 */
export const SECRET_FORM_MODES = ["keep", "replace", "clear"] as const;

export type SecretFormMode = (typeof SECRET_FORM_MODES)[number];

/**
 * A posted mode that is missing or not one of the modes keeps the stored
 * secret, so a field a disabled fieldset left out, or a tampered one, never
 * removes it.
 */
export const secretFormModeSchema: z.ZodType<SecretFormMode, unknown> = z
  .enum(SECRET_FORM_MODES)
  .catch("keep");

/**
 * The mode as the API takes it. Only "clear" removes a stored secret: a
 * replace with nothing entered leaves it as it is.
 */
export const toSecretUpdateMode = (
  mode: SecretFormMode,
  value: string
): number => {
  if (mode === "clear") {
    return SECRET_UPDATE_MODE_CLEAR;
  }

  return mode === "replace" && value !== ""
    ? SECRET_UPDATE_MODE_REPLACE
    : SECRET_UPDATE_MODE_UNCHANGED;
};
