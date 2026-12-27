import type { Locale } from "@publira/i18n";

import { isFormText } from "./form-schemas";
import { getAdminLocale } from "./locale";
import { isTenantIdFormat } from "./tenant-id-format";

export interface ActionContext {
  /** The UI locale the Action's response should be worded in. */
  locale: Locale;
  /** The tenant the Action was sent for, checked for its shape alone. */
  tenantId: string;
}

/**
 * The tenant a Server Action acts on, and the locale it answers in.
 *
 * `next/root-params` is unavailable in a Server Action, so the tenant id
 * travels in the form's `tenant_id`, or as an argument of an Action the
 * console calls directly. This is the one place its shape is checked, so an
 * Action's own schema leaves the field out. Whether the operator may act on
 * that tenant is for the API to decide, or `verifyAdminSession` before a read
 * with the service credential.
 *
 * A missing or malformed id did not come from a console screen, so there is no
 * operator to correct it, and it throws rather than answering with a message.
 */
export const getActionContext = async (
  source: FormData | string
): Promise<ActionContext> => {
  const posted = source instanceof FormData ? source.get("tenant_id") : source;

  if (!isFormText(posted) || !isTenantIdFormat(posted)) {
    throw new TypeError("tenant_id is missing or is not a tenant id");
  }

  const tenantId = posted.trim();

  return { locale: await getAdminLocale(tenantId), tenantId };
};
