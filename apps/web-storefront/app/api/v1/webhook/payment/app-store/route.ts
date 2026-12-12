import { NextResponse } from "next/server";

import { forwardAppStoreNotification } from "#lib/payment-webhook";
import { resolveWebhookTenantId } from "#lib/webhook";

/**
 * The endpoint a tenant's App Store Server Notifications V2 are sent to. A
 * static segment, so it answers before the `[provider]` route, whose provider
 * ids are the web payment providers'.
 */
export const POST = async (request: Request) => {
  const tenantId = await resolveWebhookTenantId(request);

  if (tenantId instanceof NextResponse) {
    return tenantId;
  }

  return forwardAppStoreNotification(request, { tenantId });
};
