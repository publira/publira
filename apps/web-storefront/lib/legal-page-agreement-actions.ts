"use server";

import { z } from "zod";

import { tenantIdSchema } from "./auth-input";
import { readLegalPageAgreementExemptPaths } from "./legal-page-agreements";
import { localeFormSchema } from "./locale-form";
import { resolveAccessToken } from "./session";

const checkLegalPageAgreementInputSchema = z.object({
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

/**
 * What a call is typed with. The values are still parsed: anything that can
 * POST to the Action decides what actually arrives.
 */
type CheckLegalPageAgreementInput = z.input<
  typeof checkLegalPageAgreementInputSchema
>;

/**
 * Whether the signed-in reader owes an agreement now, for the site's gate to
 * ask again after a client-side navigation, which keeps the layout the gate
 * was rendered in. `tenantId` and `locale` are bound by the layout, since
 * `next/root-params` is not available in Server Actions.
 */
export const checkLegalPageAgreementAction = async (
  tenantId: CheckLegalPageAgreementInput["tenantId"],
  locale: CheckLegalPageAgreementInput["locale"]
): Promise<string[] | null> => {
  // This Server Action only reads; the same-origin check applies to mutations.
  const parsed = checkLegalPageAgreementInputSchema.safeParse({
    locale,
    tenantId,
  });

  if (!parsed.success) {
    return null;
  }

  const accessToken = await resolveAccessToken();

  if (!accessToken) {
    return null;
  }

  return readLegalPageAgreementExemptPaths(
    parsed.data.tenantId,
    parsed.data.locale,
    accessToken
  );
};
