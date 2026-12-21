import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { PromotionCodeItem } from "#lib/promotion-code-shared";

import { updatePromotionCodeAction } from "../_lib/actions";
import { PromotionCodeLimitsFields } from "./promotion-code-limits-fields";

interface PromotionCodeEditFormProps {
  /** Where Cancel returns: the code's terms, on the same page of the list. */
  cancelHref: string;
  code: PromotionCodeItem;
  /** The page of the list the drawer was opened from, which saving returns to. */
  listToken: string;
  tenantId: string;
  /** The tenant's zone, `null` when it could not be read. */
  timeZone: string | null;
}

/**
 * The window and the limits of a code, the part of it that can change. The
 * code, the discount, and the target are fixed, so the form offers none of
 * them. Saving goes back to the code's terms.
 */
export const PromotionCodeEditForm = ({
  cancelHref,
  code,
  listToken,
  tenantId,
  timeZone,
}: PromotionCodeEditFormProps) => (
  <ActionForm.Root action={updatePromotionCodeAction} className="grid gap-5">
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="promotion_code_id" type="hidden" value={code.id} />
    <input name="list_token" type="hidden" value={listToken} />

    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
        <Message message="admin.promotion_codes.edit_description" />
      </Suspense>
    </p>

    <ActionForm.Fieldset className="grid gap-5">
      <PromotionCodeLimitsFields initialCode={code} timeZone={timeZone} />
    </ActionForm.Fieldset>

    <div className="flex justify-end gap-2">
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <LinkButton
          render={<Link href={cancelHref} scroll={false} />}
          variant="outline"
        >
          <Message message="admin.common.cancel" />
        </LinkButton>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <ActionForm.Submit>
          <ActionForm.Idle>
            <Message message="admin.promotion_codes.save" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.promotion_codes.saving" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
