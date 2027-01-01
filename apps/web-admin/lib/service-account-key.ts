import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { getMessagesFor } from "./messages";

/**
 * Mirrors `push.MaxServiceAccountJSONBytes`. A key Google issues is about
 * 2.3 KiB, so anything near this is not one; Google Play's key is held to the
 * same bound, so both forms refuse the same file.
 */
export const MAX_SERVICE_ACCOUNT_KEY_BYTES = 16 * 1024;

/**
 * The fields of a service account key that `push.ParseServiceAccount` reads,
 * which Google writes into every key it issues. The servers stay the
 * authority, and check the private key too.
 */
const serviceAccountKeySchema = z.object({
  client_email: z.string().trim().min(1),
  private_key: z.string(),
  project_id: z.string().trim().min(1),
  type: z.literal("service_account"),
});

export type ServiceAccountKeyCheck =
  | { ok: true; projectId: string }
  | { ok: false; message: string };

/**
 * What a form can tell about a service account key before a round trip: that
 * it is within the size bound, JSON, and a service account key. The FCM and
 * Google Play forms both answer with it, so the same key is refused with the
 * same message on both, whether it was chosen as a file or pasted.
 */
export const checkServiceAccountKey = async (
  json: string,
  locale: Locale
): Promise<ServiceAccountKeyCheck> => {
  const t = await getMessagesFor(locale);

  if (
    new TextEncoder().encode(json).byteLength > MAX_SERVICE_ACCOUNT_KEY_BYTES
  ) {
    return {
      message: t("admin.settings.service_account_key.validation.too_large"),
      ok: false,
    };
  }

  let key: unknown;

  try {
    key = JSON.parse(json);
  } catch {
    return {
      message: t("admin.settings.service_account_key.validation.not_json"),
      ok: false,
    };
  }

  // An array or a scalar is valid JSON, but not a key file at all.
  if (!z.object({}).safeParse(key).success) {
    return {
      message: t("admin.settings.service_account_key.validation.not_json"),
      ok: false,
    };
  }

  const parsed = serviceAccountKeySchema.safeParse(key);

  if (!parsed.success) {
    return {
      message: t(
        "admin.settings.service_account_key.validation.not_service_account"
      ),
      ok: false,
    };
  }

  return { ok: true, projectId: parsed.data.project_id };
};
