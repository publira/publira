import { NextResponse } from "next/server";

import { forwardGooglePlayNotification } from "#lib/payment-webhook";
import { resolveWebhookTenantId } from "#lib/webhook";

/**
 * The endpoint Cloud Pub/Sub pushes a tenant's Google Play real-time developer
 * notifications to. A static segment, so it answers before the `[provider]`
 * route, whose provider ids are the web payment providers'.
 */
export const POST = async (request: Request) => {
  const tenantId = await resolveWebhookTenantId(request);

  if (tenantId instanceof NextResponse) {
    return tenantId;
  }

  return forwardGooglePlayNotification(request, { tenantId });
};
