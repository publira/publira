import { toFormDataInput } from "@publira/utils/form-data";
import {
  SECRET_FORM_MODES,
  SECRET_UPDATE_MODE_REPLACE,
  toSecretUpdateMode,
} from "@publira/utils/secret-update";
import { z } from "zod";

import {
  flagOneFormSchema,
  isFormText,
  optionalFileFormSchema,
} from "./form-schemas";

/** A key is a few kilobytes; anything far larger is not one. */
const MAX_SECRET_KEY_BYTES = 64 * 1024;

/**
 * The fields `SecretKey` posts for one key, or a `ProviderCredential` for a
 * secret of a single line, which posts no file. `maxBytes` bounds the key, for a
 * key whose server holds it to a tighter bound than any key file. A pasted key
 * is held to the same bound in UTF-8 bytes as a chosen file, since either one
 * is sent to the API as the key.
 */
export const secretKeySchema = (
  tooLarge: string,
  maxBytes = MAX_SECRET_KEY_BYTES
) =>
  z.object({
    configured: flagOneFormSchema,
    file: optionalFileFormSchema.refine(
      (file) => file === undefined || file.size <= maxBytes,
      tooLarge
    ),
    mode: z.enum(SECRET_FORM_MODES),
    text: z
      .preprocess((value) => (isFormText(value) ? value : ""), z.string())
      .refine(
        (text) => new TextEncoder().encode(text).byteLength <= maxBytes,
        tooLarge
      ),
  });

type SecretKeyInput = z.output<ReturnType<typeof secretKeySchema>>;

/** A file chosen wins over pasted text, and neither leaves the key as it is. */
const hasNewSecretKey = (key: SecretKeyInput): boolean =>
  key.mode === "replace" && (key.file !== undefined || key.text.trim() !== "");

/**
 * Whether the key is there after the save, stored or newly entered. A stored
 * key opened for replacing and left empty is still there.
 */
export const hasSecretKey = (key: SecretKeyInput): boolean =>
  hasNewSecretKey(key) || (key.configured && key.mode !== "clear");

/** A change to one stored secret; `value` is empty unless the mode replaces it. */
export interface SecretKeyUpdate {
  /** A `SecretUpdateMode` value. */
  mode: number;
  value: string;
}

/** The key as the API's `SecretUpdateMode` and value. */
export const toSecretKeyUpdate = async (
  key: SecretKeyInput
): Promise<SecretKeyUpdate> => {
  const value =
    key.mode === "replace"
      ? (key.file ? await key.file.text() : key.text).trim()
      : "";

  const mode = toSecretUpdateMode(key.mode, value);

  return { mode, value: mode === SECRET_UPDATE_MODE_REPLACE ? value : "" };
};

/** Reads the fields posted under `name`. */
export const secretKeyFormInput = (formData: FormData, name: string) =>
  toFormDataInput(formData, {
    configured: { kind: "value", name: `${name}_configured` },
    file: { kind: "file", name: `${name}_file` },
    mode: { kind: "value", name: `${name}_mode` },
    text: { kind: "value", name },
  });
