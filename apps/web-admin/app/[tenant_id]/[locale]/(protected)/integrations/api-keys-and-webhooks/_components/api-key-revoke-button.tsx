import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import type { ApiKeyItem } from "#lib/api-keys";
import { getMessages } from "#lib/get-messages";

import { revokeApiKeyAction } from "../_lib/actions";

/** Refuses one key from now on, once the administrator confirms it. */
export const ApiKeyRevokeButton = async ({
  apiKey,
  tenantId,
}: {
  apiKey: Pick<ApiKeyItem, "id" | "name">;
  tenantId: string;
}) => {
  const t = await getMessages();

  return (
    <ConfirmButton.Root
      action={revokeApiKeyAction}
      className="justify-items-end"
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="api_key_id" type="hidden" value={apiKey.id} />
      <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
        <ConfirmButton.Trigger
          aria-label={t("admin.settings.api_keys.revoke_aria", {
            name: apiKey.name,
          })}
          size="sm"
        >
          <ActionForm.Idle>
            <Message message="admin.settings.api_keys.revoke" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.settings.api_keys.revoking" />
          </ActionForm.Pending>
        </ConfirmButton.Trigger>
      </Suspense>
      <ConfirmButton.Content>
        <ConfirmButton.Header>
          <ConfirmButton.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.settings.api_keys.revoke_confirm_title" />
            </Suspense>
          </ConfirmButton.Title>
          <ConfirmButton.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message
                message="admin.settings.api_keys.revoke_confirm_description"
                values={{ name: apiKey.name }}
              />
            </Suspense>
          </ConfirmButton.Description>
        </ConfirmButton.Header>
        <ConfirmButton.Footer>
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <ConfirmButton.Action>
              <Message message="admin.settings.api_keys.revoke_confirm_action" />
            </ConfirmButton.Action>
          </Suspense>
        </ConfirmButton.Footer>
      </ConfirmButton.Content>
    </ConfirmButton.Root>
  );
};
