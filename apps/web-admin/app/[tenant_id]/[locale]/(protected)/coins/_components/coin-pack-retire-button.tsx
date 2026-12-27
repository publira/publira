import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { retireCoinPackAction } from "../_lib/actions";

interface CoinPackRetireButtonProps {
  coinName: string;
  id: string;
  /** The pack as its row names it, for the dialog to say which one goes. */
  title: string;
  tenantId: string;
}

/**
 * Takes a pack off sale for good, once the administrator has confirmed it.
 * The row leaves the list with the button in it, so success is a toast.
 */
export const CoinPackRetireButton = ({
  coinName,
  id,
  tenantId,
  title,
}: CoinPackRetireButtonProps) => (
  <ConfirmButton.Root action={retireCoinPackAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="coin_pack_id" type="hidden" value={id} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.coins.packs.retire_action" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.coins.packs.retiring" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.coins.packs.retire_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message
              message="admin.coins.packs.retire_confirm_description"
              values={{ coin_name: coinName, pack: title }}
            />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.coins.packs.retire_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
