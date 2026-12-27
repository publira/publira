import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { formatPrice } from "@publira/utils";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";

import { refundPurchaseAction } from "../_lib/actions";
import * as RefundDraft from "./refund-draft";
import type { RefundAmountBounds } from "./refund-draft";

const ZERO = 0n;

interface RefundPurchaseButtonProps {
  /**
   * What can be refunded, for a purchase a refund in part is possible on.
   * `null` refunds all that is left and asks for no amount: a pack of coins is
   * only ever refunded in full, and an amount in no currency is no amount.
   */
  bounds: RefundAmountBounds | null;
  locale: Locale;
  purchaseId: string;
  tenantId: string;
}

/**
 * Refunds the purchase once staff confirm it with a reason, and, where a
 * refund in part is possible, the amount to give back, which starts at all
 * that is left.
 *
 * A refund the API refused is reported under the button; one it made re-renders
 * the drawer around the refunded purchase, so success is a toast.
 */
export const RefundPurchaseButton = ({
  bounds,
  locale,
  purchaseId,
  tenantId,
}: RefundPurchaseButtonProps) => {
  const formId = `refund-purchase-${purchaseId}`;

  return (
    <ConfirmButton.Root
      action={refundPurchaseAction}
      className="justify-items-start gap-2"
      id={formId}
    >
      <Reauthentication.Request />
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="purchase_id" type="hidden" value={purchaseId} />
      {bounds ? (
        <input name="currency" type="hidden" value={bounds.currency} />
      ) : null}
      {/* A refund the drawer re-renders around starts the draft over, at what
          is left of the purchase as it stands now. */}
      <RefundDraft.Root
        bounds={bounds}
        key={bounds ? `${bounds.left}-${bounds.requested}` : "whole"}
      >
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <ConfirmButton.Trigger>
            <ActionForm.Idle>
              <Message message="admin.purchases.refund" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.purchases.refunding" />
            </ActionForm.Pending>
          </ConfirmButton.Trigger>
        </Suspense>
        <ConfirmButton.Content>
          <ConfirmButton.Header>
            <ConfirmButton.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                <Message message="admin.purchases.refund_confirm_title" />
              </Suspense>
            </ConfirmButton.Title>
            <ConfirmButton.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                {bounds ? (
                  <Message message="admin.purchases.refund_confirm_description_amount" />
                ) : (
                  <Message message="admin.purchases.refund_confirm_description" />
                )}
              </Suspense>
            </ConfirmButton.Description>
          </ConfirmButton.Header>

          {bounds ? (
            <Field.Root className="mt-4">
              <Field.Label required>
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="admin.purchases.refund_amount" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <RefundDraft.AmountInput formId={formId} />
                <ActionForm.FieldError name="amount" />
              </Field.Content>
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                  {bounds.requested > ZERO ? (
                    <Message
                      message="admin.purchases.refund_amount_waiting_description"
                      values={{
                        amount: formatPrice(bounds.requested, {
                          currency: bounds.currency,
                          locale,
                        }),
                      }}
                    />
                  ) : (
                    <Message
                      message="admin.purchases.refund_amount_description"
                      values={{
                        amount: formatPrice(bounds.left, {
                          currency: bounds.currency,
                          locale,
                        }),
                      }}
                    />
                  )}
                </Suspense>{" "}
                <RefundDraft.AmountNote />
              </Field.Description>
            </Field.Root>
          ) : null}

          <Field.Root className="mt-4">
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                <Message message="admin.purchases.reason" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <RefundDraft.Textarea formId={formId} />
              <ActionForm.FieldError name="reason" />
            </Field.Content>
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                <Message message="admin.purchases.reason_description" />
              </Suspense>
            </Field.Description>
          </Field.Root>

          <ConfirmButton.Footer>
            <Suspense fallback={<SkeletonButton className="w-20" />}>
              <RefundDraft.ConfirmButton>
                <Message message="admin.purchases.refund_confirm_action" />
              </RefundDraft.ConfirmButton>
            </Suspense>
          </ConfirmButton.Footer>
        </ConfirmButton.Content>
      </RefundDraft.Root>
    </ConfirmButton.Root>
  );
};
