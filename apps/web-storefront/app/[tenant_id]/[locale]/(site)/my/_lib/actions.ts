"use server";

import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { apiClient, buildSessionHeaders } from "#lib/api-client";
import { submittedTenantId, tenantIdSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  LOCALE_FIELD_NAME,
  localeFormSchema,
  requireFormLocale,
} from "#lib/locale-form";
import { tenantLocalePath } from "#lib/tenant-locale-path";

const BILLING_RETURN_TO = "/my";

const billingFormSchema = z.object({
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

/**
 * Hand the reader to Stripe's billing portal, where they change their payment
 * method, see their invoices, and cancel; the portal returns them to `/my`.
 *
 * A reader who has never subscribed, or a site that no longer takes payments
 * through Stripe, is `billing=unavailable`; anything else is `billing=error`.
 */
export const openBillingPortalAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = billingFormSchema.safeParse(
    toFormDataInput(formData, { locale: "value", tenantId: "value" })
  );

  if (!parsed.success) {
    redirect(
      await tenantLocalePath(
        submittedTenantId(formData),
        submittedLocale,
        `${BILLING_RETURN_TO}?billing=error`
      )
    );
  }

  const { locale, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    BILLING_RETURN_TO,
    tenantId
  );

  let portalURL = "";
  let failure: "error" | "unavailable" | null = null;

  try {
    const response = await withPublicSessionReauth(
      locale,
      BILLING_RETURN_TO,
      () =>
        apiClient.subscription.createBillingPortalSession(
          { tenant: { tenantId } },
          buildSessionHeaders(accessToken)
        ),
      tenantId
    );

    portalURL = response.url.trim();
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    failure = isRpcError(error, Code.FailedPrecondition)
      ? "unavailable"
      : "error";
  }

  if (failure || !portalURL) {
    redirect(
      await tenantLocalePath(
        tenantId,
        locale,
        `${BILLING_RETURN_TO}?billing=${failure ?? "error"}`
      )
    );
  }

  redirect(portalURL);
};
