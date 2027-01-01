import type { Locale } from "@publira/i18n";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatBasisPoints, formatPrice } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { PurchaseItem } from "#lib/purchases";
import type { TenantInvoice } from "#lib/tenant";

/**
 * Who a taxed purchase was charged by, as the tenant names itself now: the
 * receipt names it the same way.
 */
export type PurchaseIssuer = Pick<
  TenantInvoice,
  "legalName" | "registrationNumber"
>;

/**
 * The tax a purchase includes, and the name and registration number it was
 * charged under, which is what a reader keeping the purchase as an invoice
 * needs. A purchase that was charged no tax states none of it, and a name or
 * a number the tenant has not entered is left out. A purchase the App Store or
 * Google Play charged states its tax alone: the store issued its receipt, so
 * the tenant's name and number are not what it was charged under.
 */
export const PurchaseTax = ({
  issuer,
  locale,
  purchase,
}: {
  issuer: PurchaseIssuer;
  locale: Locale;
  purchase: PurchaseItem;
}) => {
  if (!purchase.tax) {
    return null;
  }

  const issuedByTenant = !purchase.chargedByStore;

  return (
    <>
      <div>
        <dt>
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="storefront.library.tax_label" />
          </Suspense>
        </dt>
        <dd className="mt-1 text-foreground tabular-nums">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message
              message="storefront.library.tax_value"
              values={{
                amount: formatPrice(purchase.tax.amount, {
                  currency: purchase.currency,
                  locale,
                }),
                rate: formatBasisPoints(purchase.tax.rateBps, { locale }),
              }}
            />
          </Suspense>
        </dd>
      </div>
      {issuedByTenant && issuer.legalName ? (
        <div>
          <dt>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="storefront.library.issuer" />
            </Suspense>
          </dt>
          <dd className="mt-1 text-foreground">{issuer.legalName}</dd>
        </div>
      ) : null}
      {issuedByTenant && issuer.registrationNumber ? (
        <div>
          <dt>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="storefront.library.registration_number" />
            </Suspense>
          </dt>
          <dd className="mt-1 text-foreground tabular-nums">
            {issuer.registrationNumber}
          </dd>
        </div>
      ) : null}
    </>
  );
};
