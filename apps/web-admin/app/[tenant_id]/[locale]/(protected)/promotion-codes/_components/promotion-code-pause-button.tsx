import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SettledToast } from "#components/settled-toast";

import { setPromotionCodePausedAction } from "../_lib/actions";

interface PromotionCodePauseButtonProps {
  codeId: string;
  /** Whether the code is paused now, which makes the button resume it. */
  paused: boolean;
  tenantId: string;
}

/**
 * Pauses the code, which refuses it until it is resumed, or resumes a paused
 * one. The drawer is re-rendered around the code as it then stands, so
 * success is a toast and a refusal is said under the button.
 */
export const PromotionCodePauseButton = ({
  codeId,
  paused,
  tenantId,
}: PromotionCodePauseButtonProps) => (
  <ActionForm.Root
    action={setPromotionCodePausedAction}
    className="grid gap-2"
    showSuccess={false}
  >
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="promotion_code_id" type="hidden" value={codeId} />
    <input name="paused" type="hidden" value={paused ? "0" : "1"} />
    <SettledToast />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ActionForm.Submit variant="outline">
        {paused ? (
          <>
            <ActionForm.Idle>
              <Message message="admin.promotion_codes.resume" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.promotion_codes.resuming" />
            </ActionForm.Pending>
          </>
        ) : (
          <>
            <ActionForm.Idle>
              <Message message="admin.promotion_codes.pause" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.promotion_codes.pausing" />
            </ActionForm.Pending>
          </>
        )}
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);
