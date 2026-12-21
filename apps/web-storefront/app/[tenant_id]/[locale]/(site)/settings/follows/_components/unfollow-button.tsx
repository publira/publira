import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { Message } from "#components/message";
import { UntilActionSucceeds } from "#components/until-action-succeeds";
import type { FollowTargetKind } from "#lib/follow";
import { toggleFollowAction } from "#lib/follow-actions";

/** `aria-label` names the series or creator it unfollows. */
export const UnfollowButton = ({
  "aria-label": ariaLabel,
  returnTo,
  targetId,
  targetKind,
  tenantId,
}: {
  "aria-label": string;
  returnTo: string;
  targetId: string;
  targetKind: FollowTargetKind;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={toggleFollowAction}
    className="grid justify-items-end gap-2"
  >
    <LocaleField />
    <input name="intent" type="hidden" value="unfollow" />
    <input name="returnTo" type="hidden" value={returnTo} />
    <input name="targetId" type="hidden" value={targetId} />
    <input name="targetKind" type="hidden" value={targetKind} />
    <input name="tenantId" type="hidden" value={tenantId} />
    <UntilActionSucceeds>
      <Suspense fallback={<SkeletonButton className="w-22" size="sm" />}>
        <ActionForm.Submit aria-label={ariaLabel} size="sm" variant="outline">
          <ActionForm.Idle>
            <Message message="storefront.follow.unfollow" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="storefront.follow.pending" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </UntilActionSucceeds>
  </ActionForm.Root>
);
